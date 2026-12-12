import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, lte } from 'drizzle-orm';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, DB } from '../../common/tokens.js';
import type { Db, DbOrTx } from '../../infra/db/db.js';
import { consentDocuments, userConsents } from '../../infra/db/schema.js';
import { REQUIRED_SIGNUP_KINDS } from '../../seed/data.js';

export type ConsentDocument = typeof consentDocuments.$inferSelect;

export function toApiDocument(d: ConsentDocument) {
  return {
    kind: d.kind,
    version: d.version,
    title: d.title,
    url: d.url,
    publishedAt: d.publishedAt.toISOString(),
    requiredForSignup: d.requiredForSignup,
  };
}

@Injectable()
export class LegalService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Latest published version of each document kind. */
  async current(kinds?: string[]): Promise<ConsentDocument[]> {
    const rows = await this.db
      .select()
      .from(consentDocuments)
      .where(
        and(
          lte(consentDocuments.publishedAt, this.clock.now()),
          kinds && kinds.length ? inArray(consentDocuments.kind, kinds) : undefined,
        ),
      )
      .orderBy(consentDocuments.kind, desc(consentDocuments.publishedAt));
    const latest = new Map<string, ConsentDocument>();
    for (const r of rows) if (!latest.has(r.kind)) latest.set(r.kind, r);
    return [...latest.values()];
  }

  /**
   * Checks that the accepted versions are the current ones and that every
   * required kind is present. Returns the documents to record.
   */
  async resolveAccepted(
    accepted: Array<{ kind: string; version: string }>,
    requiredKinds: readonly string[],
    field = 'acceptedDocuments',
  ): Promise<ConsentDocument[]> {
    const current = new Map((await this.current()).map((d) => [d.kind, d]));
    const missing = requiredKinds.filter((k) => !accepted.some((a) => a.kind === k));
    if (missing.length) {
      throw new ApiError(422, 'consent_required', 'Required consent missing', { kinds: missing }, [
        { field, code: 'consent_required', params: { kinds: missing } },
      ]);
    }
    const outdated = accepted.filter((a) => current.get(a.kind)?.version !== a.version).map((a) => a.kind);
    if (outdated.length) {
      throw new ApiError(422, 'consent_outdated', 'A newer document version exists', { kinds: outdated }, [
        { field, code: 'consent_outdated', params: { kinds: outdated } },
      ]);
    }
    return accepted.map((a) => current.get(a.kind)!);
  }

  async record(
    tx: DbOrTx,
    userId: string,
    docs: ConsentDocument[],
    meta: { source: string; ip: string | null; userAgent: string | null },
  ) {
    if (!docs.length) return;
    await tx.insert(userConsents).values(
      docs.map((d) => ({ userId, documentId: d.id, granted: true, source: meta.source, ip: meta.ip, userAgent: meta.userAgent })),
    );
  }

  /** The user's latest answer for the current version of each kind (null = never answered). */
  async answers(userId: string, kinds?: string[]): Promise<Map<string, { doc: ConsentDocument; granted: boolean | null; at: Date | null }>> {
    const docs = await this.current(kinds);
    const out = new Map(docs.map((d) => [d.kind, { doc: d, granted: null as boolean | null, at: null as Date | null }]));
    if (!docs.length) return out;
    const rows = await this.db
      .select({ documentId: userConsents.documentId, granted: userConsents.granted, createdAt: userConsents.createdAt })
      .from(userConsents)
      .where(and(eq(userConsents.userId, userId), inArray(userConsents.documentId, docs.map((d) => d.id))))
      .orderBy(desc(userConsents.createdAt));
    for (const d of docs) {
      const r = rows.find((x) => x.documentId === d.id);
      if (r) out.set(d.kind, { doc: d, granted: r.granted, at: r.createdAt });
    }
    return out;
  }

  /** True only if the user said yes to the current version of this kind and has not withdrawn it. */
  async granted(userId: string, kind: string): Promise<boolean> {
    return (await this.answers(userId, [kind])).get(kind)?.granted === true;
  }

  /** Of these people, those whose latest answer to the current version of `kind` is yes. */
  async grantedUsers(userIds: string[], kind: string): Promise<Set<string>> {
    const [doc] = await this.current([kind]);
    const ids = [...new Set(userIds)];
    if (!doc || !ids.length) return new Set();
    const rows = await this.db
      .select({ userId: userConsents.userId, granted: userConsents.granted })
      .from(userConsents)
      .where(and(inArray(userConsents.userId, ids), eq(userConsents.documentId, doc.id)))
      .orderBy(desc(userConsents.createdAt));
    const latest = new Map<string, boolean>();
    for (const r of rows) if (!latest.has(r.userId)) latest.set(r.userId, r.granted);
    return new Set([...latest].filter(([, g]) => g).map(([id]) => id));
  }

  /**
   * Lawyer task Б8: publishes a new version of documents (all current kinds by default) once the lawyer approved the texts
   * on the website. From `at`, everyone is asked to accept the required ones again (`next.kind = accept_terms`).
   * Safe to run twice (an existing kind+version is skipped).
   */
  async publishVersion(version: string, kinds?: string[], at = this.clock.now()) {
    if (!/^\d{4}-\d{2}-\d{2}(-[a-z0-9]+)?$/.test(version)) throw new Error('version must look like 2027-01-15');
    const docs = await this.current(kinds);
    if (kinds?.length && docs.length !== kinds.length) throw new Error(`unknown kinds: ${kinds.filter((k) => !docs.some((d) => d.kind === k)).join(', ')}`);
    const rows = await this.db
      .insert(consentDocuments)
      .values(docs.map((d) => ({ kind: d.kind, version, title: d.title, url: d.url, requiredForSignup: d.requiredForSignup, publishedAt: at })))
      .onConflictDoNothing()
      .returning({ kind: consentDocuments.kind });
    return rows.map((r) => r.kind);
  }

  /** Required documents whose current version the user has not accepted yet. */
  async toAccept(userId: string): Promise<ConsentDocument[]> {
    const required = await this.current([...REQUIRED_SIGNUP_KINDS]);
    if (!required.length) return [];
    const rows = await this.db
      .select({ documentId: userConsents.documentId, granted: userConsents.granted, createdAt: userConsents.createdAt })
      .from(userConsents)
      .where(and(eq(userConsents.userId, userId), inArray(userConsents.documentId, required.map((d) => d.id))))
      .orderBy(desc(userConsents.createdAt));
    const latestByDoc = new Map<string, boolean>();
    for (const r of rows) if (!latestByDoc.has(r.documentId)) latestByDoc.set(r.documentId, r.granted);
    return required.filter((d) => latestByDoc.get(d.id) !== true);
  }
}
