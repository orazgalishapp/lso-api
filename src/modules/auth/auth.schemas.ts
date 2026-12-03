import { z } from 'zod';
import { RULES } from '../../config/config.js';
import { lang } from '../../common/validation.js';

const accepted = z.object({ kind: z.string().min(1).max(64), version: z.string().min(1).max(32) });

export const signupProfile = z.object({
  displayName: z.string().trim().min(1).max(80),
  birthDate: z.string(),
  explainLang: lang,
  uiLang: lang.optional(),
  acceptedDocuments: z.array(accepted).max(20),
  marketingOptIn: z.boolean().optional().default(false),
  intent: z
    .object({
      planCode: z.string().max(40).optional(),
      next: z.enum(['test']).optional(),
      role: z.enum(['student', 'tutor']).optional(),
      utm: z.record(z.string().max(40), z.string().max(200)).optional(),
    })
    .optional(),
});
export type SignupProfileInput = z.infer<typeof signupProfile>;

const phone = z.string().max(32);
const captchaToken = z.string().max(4096).optional();

export const phoneStart = z.discriminatedUnion('purpose', [
  z.object({ purpose: z.literal('signup'), phone, profile: signupProfile, captchaToken }),
  z.object({ purpose: z.literal('login'), phone, captchaToken }),
]);

const password = z.string().max(RULES.password.maxLength);
const email = z.string().trim().max(254).pipe(z.email());

export const emailSignup = z.object({ email, password, profile: signupProfile, captchaToken });
export const emailLogin = z.object({ email, password, captchaToken });
export const verifyCode = z.object({ code: z.string().regex(/^[0-9]{6}$/) });
export const resend = z.object({ captchaToken }).optional();
export const resetStart = z.object({ contact: z.string().trim().min(1).max(254), captchaToken });
export const resetComplete = z.object({ resetToken: z.string().min(10).max(200), newPassword: password });
