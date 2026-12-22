/** The few Telegram Bot API calls we use. https://core.telegram.org/bots/api */
export interface TgButton {
  text: string;
  /** Opens a page. */
  url?: string;
  /** Comes back to the bot as a callback. */
  data?: string;
  /** With `url`: Telegram adds signed proof of who pressed it, so the site can sign them in. Needs the domain set in BotFather. */
  loginUrl?: string;
  /** Blue, green, red. Old Telegram apps show a plain button. */
  style?: 'primary' | 'success' | 'danger';
}
export interface TgSendOptions {
  /** A one-time full-screen animation (private chats, new messages only). */
  effect?: 'confetti';
  /** Address of a picture; the text becomes its caption. */
  photo?: string;
}
export type TgKeyboard = TgButton[][];
export interface TgUpdate {
  update_id: number;
  message?: { message_id: number; chat: { id: number; type: string }; from?: { language_code?: string }; text?: string };
  callback_query?: { id: string; data?: string; from?: { language_code?: string }; message?: { message_id: number; chat: { id: number; type: string } } };
}

export interface TelegramClient {
  /** `html`: Telegram's small HTML set; everything people typed must go through `esc`. Returns the message id. */
  send(chatId: string, html: string, keyboard?: TgKeyboard, opts?: TgSendOptions): Promise<number>;
  /** Deletes one of the bot's messages (Telegram allows it for 48 hours). */
  remove(chatId: string, messageId: number): Promise<void>;
  edit(chatId: string, messageId: number, html: string, keyboard?: TgKeyboard): Promise<void>;
  answerCallback(id: string): Promise<void>;
  setCommands(lang: 'ru' | 'kk', commands: Array<{ command: string; description: string }>): Promise<void>;
  updates(offset: number, timeoutSec: number, signal: AbortSignal): Promise<TgUpdate[]>;
}

export class TelegramError extends Error {
  constructor(
    readonly code: number,
    description: string,
    readonly retryAfterSec: number | null = null,
  ) {
    super(`Telegram ${code}: ${description}`);
  }
  /** The person blocked the bot or deleted their Telegram account: nothing can be sent until they press Start again. */
  get unreachable() {
    return this.code === 403 || (this.code === 400 && /chat not found/i.test(this.message));
  }
}

/** Telegram's own confetti effect. Not in the documentation, so a refusal sends the same message without it. */
const EFFECTS = { confetti: '5046509860389126442' } as const;
const LOGIN_RETRY_MS = 3_600_000;

/** Over HTTPS. The token is part of every address, so an address must never reach a log or an error text. */
export class HttpTelegramClient implements TelegramClient {
  /** Until when sign-in buttons go out as ordinary links (the site's domain is not set for the bot in BotFather). */
  private loginOffUntil = 0;

  constructor(private readonly token: string) {}

  async send(chatId: string, html: string, keyboard?: TgKeyboard, opts: TgSendOptions = {}) {
    if (opts.photo) {
      try {
        return (await this.deliver<{ message_id: number }>('sendPhoto', { chat_id: chatId, photo: opts.photo, caption: html, parse_mode: 'HTML' }, keyboard, opts.effect)).message_id;
      } catch (err) {
        if (!(err instanceof TelegramError && err.code === 400) || err.unreachable) throw err; // no picture: the words still go
      }
    }
    const m = await this.deliver<{ message_id: number }>('sendMessage', { chat_id: chatId, text: html, ...TEXT }, keyboard, opts.effect);
    return m.message_id;
  }
  async remove(chatId: string, messageId: number) {
    await this.call('deleteMessage', { chat_id: chatId, message_id: messageId });
  }
  async edit(chatId: string, messageId: number, html: string, keyboard?: TgKeyboard) {
    try {
      await this.deliver('editMessageText', { chat_id: chatId, message_id: messageId, text: html, ...TEXT }, keyboard);
    } catch (err) {
      // The same button pressed twice: there is nothing to change.
      if (!(err instanceof TelegramError && /not modified/i.test(err.message))) throw err;
    }
  }
  async answerCallback(id: string) {
    await this.call('answerCallbackQuery', { callback_query_id: id });
  }
  async setCommands(lang: 'ru' | 'kk', commands: Array<{ command: string; description: string }>) {
    // Russian is also what people with any other Telegram language see.
    if (lang === 'ru') await this.call('setMyCommands', { commands });
    await this.call('setMyCommands', { commands, language_code: lang });
  }
  async updates(offset: number, timeoutSec: number, signal: AbortSignal) {
    return this.call<TgUpdate[]>('getUpdates', { offset, timeout: timeoutSec, allowed_updates: ['message', 'callback_query'] }, (timeoutSec + 10) * 1000, signal);
  }

  /** Sends with the extras (sign-in buttons, effect) and, if Telegram refuses one of them, without it. */
  private async deliver<T>(method: string, params: Record<string, unknown>, keyboard?: TgKeyboard, effect?: keyof typeof EFFECTS): Promise<T> {
    let login = Date.now() >= this.loginOffUntil;
    let fx = effect;
    for (;;) {
      try {
        return await this.call<T>(method, { ...params, ...(fx ? { message_effect_id: EFFECTS[fx] } : {}), ...markup(keyboard, login) });
      } catch (err) {
        const why = err instanceof TelegramError && err.code === 400 ? err.message : '';
        if (fx && /effect/i.test(why)) fx = undefined;
        else if (login && /domain|login_?url/i.test(why)) {
          login = false;
          this.loginOffUntil = Date.now() + LOGIN_RETRY_MS;
        } else throw err;
      }
    }
  }

  private async call<T = unknown>(method: string, params: Record<string, unknown>, timeoutMs = 10_000, signal?: AbortSignal): Promise<T> {
    let body: { ok?: boolean; result?: T; error_code?: number; description?: string; parameters?: { retry_after?: number } };
    let status = 0;
    try {
      const limit = AbortSignal.timeout(timeoutMs);
      const res = await fetch(`https://api.telegram.org/bot${this.token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
        signal: signal ? AbortSignal.any([signal, limit]) : limit,
      });
      status = res.status;
      body = (await res.json()) as typeof body;
    } catch (err) {
      throw new TelegramError(status, `${method} failed (${(err as Error).name})`);
    }
    if (!body.ok) throw new TelegramError(body.error_code ?? status, body.description ?? method, body.parameters?.retry_after ?? null);
    return body.result as T;
  }
}

const TEXT = { parse_mode: 'HTML', link_preview_options: { is_disabled: true } };

const markup = (keyboard: TgKeyboard | undefined, login: boolean) =>
  keyboard?.length
    ? {
        reply_markup: {
          inline_keyboard: keyboard.map((row) =>
            row.map((b) => ({
              text: b.text,
              ...(b.style ? { style: b.style } : {}),
              ...(b.loginUrl && login ? { login_url: { url: b.loginUrl } } : b.url ? { url: b.url } : { callback_data: b.data }),
            })),
          ),
        },
      }
    : {};
