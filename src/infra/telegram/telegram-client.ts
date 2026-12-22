/** The few Telegram Bot API calls we use. https://core.telegram.org/bots/api */
export interface TgButton {
  text: string;
  /** Opens a page. */
  url?: string;
  /** Comes back to the bot as a callback. */
  data?: string;
}
export type TgKeyboard = TgButton[][];
export interface TgUpdate {
  update_id: number;
  message?: { message_id: number; chat: { id: number; type: string }; from?: { language_code?: string }; text?: string };
  callback_query?: { id: string; data?: string; from?: { language_code?: string }; message?: { message_id: number; chat: { id: number; type: string } } };
}

export interface TelegramClient {
  send(chatId: string, text: string, keyboard?: TgKeyboard): Promise<void>;
  edit(chatId: string, messageId: number, text: string, keyboard?: TgKeyboard): Promise<void>;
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

/** Over HTTPS. The token is part of every address, so an address must never reach a log or an error text. */
export class HttpTelegramClient implements TelegramClient {
  constructor(private readonly token: string) {}

  async send(chatId: string, text: string, keyboard?: TgKeyboard) {
    await this.call('sendMessage', { chat_id: chatId, text, link_preview_options: { is_disabled: true }, ...markup(keyboard) });
  }
  async edit(chatId: string, messageId: number, text: string, keyboard?: TgKeyboard) {
    try {
      await this.call('editMessageText', { chat_id: chatId, message_id: messageId, text, link_preview_options: { is_disabled: true }, ...markup(keyboard) });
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

const markup = (keyboard?: TgKeyboard) =>
  keyboard?.length
    ? { reply_markup: { inline_keyboard: keyboard.map((row) => row.map((b) => (b.url ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.data }))) } }
    : {};
