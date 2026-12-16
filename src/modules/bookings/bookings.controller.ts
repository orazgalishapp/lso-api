import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Param, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { AppRequest } from '../../common/http.js';
import { IdempotencyService } from '../../common/idempotency.service.js';
import { parseBody } from '../../common/validation.js';
import { SessionGuard } from '../auth/session.guard.js';
import { RecordingsService } from './recordings.service.js';
import { addNoteSchema, LessonNotesService } from './lesson-notes.service.js';
import { z } from 'zod';
import { BookingsService, cancelSchema, consentSchema, createBookingSchema, listSchema, rateSchema,
  quizSchema, rescheduleSchema, setPlanSchema } from './bookings.service.js';

@Controller('v1/bookings')
@UseGuards(SessionGuard)
export class BookingsController {
  constructor(
    @Inject(BookingsService) private readonly bookings: BookingsService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(RecordingsService) private readonly recordings: RecordingsService,
    @Inject(LessonNotesService) private readonly notes: LessonNotesService,
  ) {}

  @Post()
  @HttpCode(201)
  create(@Body() body: unknown, @Req() req: AppRequest, @Headers('idempotency-key') key?: string) {
    const input = parseBody(createBookingSchema, body);
    const userId = req.auth!.userId;
    return this.idempotency.run(`booking:${userId}`, key, body, () => this.bookings.create(userId, input));
  }

  @Get()
  async list(@Query() query: unknown, @Req() req: AppRequest) {
    const { when } = parseBody(listSchema, query);
    return { items: await this.bookings.list(req.auth!.userId, when) };
  }

  /** «Все уроки с …»: all lessons between me and one person, with every word and mistake marked in them. */
  @Get('together')
  together(@Query() query: unknown, @Req() req: AppRequest) {
    const { with: other } = parseBody(z.strictObject({ with: z.string() }), query);
    return this.notes.together(req.auth!.userId, other);
  }

  @Get(':id')
  get(@Param('id') id: string, @Req() req: AppRequest) {
    return this.bookings.get(req.auth!.userId, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    const { reason } = parseBody(cancelSchema, body);
    return this.bookings.cancel(req.auth!.userId, id, reason);
  }

  /** The tutor: «Завершить урок». Decides the outcome now and closes the room for both. */
  @Post(':id/finish')
  @HttpCode(200)
  finish(@Param('id') id: string, @Req() req: AppRequest) {
    return this.bookings.finish(req.auth!.userId, id);
  }

  /** The student moves the lesson to another free time of the same tutor. Returns the new lesson. */
  @Post(':id/reschedule')
  @HttpCode(200)
  reschedule(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    const { startsAt } = parseBody(rescheduleSchema, body);
    return this.bookings.reschedule(req.auth!.userId, id, startsAt);
  }

  /** The student rates a completed lesson (1–5 stars, tags, comment); can change it for a few days. */
  @Put(':id/rating')
  rate(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    return this.bookings.rate(req.auth!.userId, id, parseBody(rateSchema, body));
  }

  /** The student finished the lesson's practice quiz (words and marked mistakes). */
  @Put(':id/quiz')
  quiz(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    return this.bookings.saveQuiz(req.auth!.userId, id, parseBody(quizSchema, body));
  }

  /** The student: "I paid the tutor". */
  @Post(':id/payment/sent')
  @HttpCode(200)
  paymentSent(@Param('id') id: string, @Req() req: AppRequest) {
    return this.bookings.markPayment(req.auth!.userId, id, 'sent');
  }

  /** The tutor: "I received the payment". */
  @Post(':id/payment/received')
  @HttpCode(200)
  paymentReceived(@Param('id') id: string, @Req() req: AppRequest) {
    return this.bookings.markPayment(req.auth!.userId, id, 'received');
  }

  @Put(':id/recording-consent')
  recordingConsent(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    const { granted } = parseBody(consentSchema, body);
    return this.bookings.setRecordingConsent(req.auth!.userId, id, granted);
  }

  /** Recordings of this lesson (only the student and the tutor). */
  @Get(':id/recordings')
  async recordingList(@Param('id') id: string, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    await this.bookings.assertInLesson(req.auth!.userId, id);
    res.setHeader('Cache-Control', 'private, no-store');
    return this.recordings.list(id);
  }

  /** The video file. Supports `Range` so the player can seek. Never cached by proxies. */
  @Get(':id/recordings/:recordingId/file')
  async recordingFile(@Param('id') id: string, @Param('recordingId') recId: string, @Req() req: AppRequest, @Res() res: Response) {
    await this.bookings.assertInLesson(req.auth!.userId, id);
    const found = await this.recordings.file(id, recId);
    res.setHeader('Cache-Control', 'private, no-store');
    // S3: a 10-minute signed link; the browser's video player follows it (and seeks with Range there).
    if ('url' in found) return res.redirect(302, found.url);
    const { path, size } = found;
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Disposition', 'inline; filename="lso-lesson.mp4"');
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
    if (m && (m[1] || m[2])) {
      // "bytes=100-199", "bytes=100-" or the last N bytes "bytes=-500".
      const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start >= size || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${size}`);
        return res.end();
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      res.setHeader('Content-Length', String(end - start + 1));
      return this.recordings.stream(path, { start, end }).pipe(res);
    }
    res.status(200).setHeader('Content-Length', String(size));
    return this.recordings.stream(path).pipe(res);
  }

  /** Either person can delete a recording of their lesson. */
  @Delete(':id/recordings/:recordingId')
  @HttpCode(204)
  async recordingDelete(@Param('id') id: string, @Param('recordingId') recId: string, @Req() req: AppRequest) {
    await this.bookings.assertInLesson(req.auth!.userId, id);
    await this.recordings.remove(id, recId);
  }

  /** «Конспект урока»: what the tutor marked, each with its moment (bookmarks in the recording). */
  @Get(':id/notes')
  notesList(@Param('id') id: string, @Req() req: AppRequest) {
    return this.notes.list(req.auth!.userId, id);
  }

  /** The tutor marks a word, mistake, slide, stage or game round. Words and mistakes also go to the student's lists. */
  @Post(':id/notes')
  @HttpCode(201)
  noteAdd(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    return this.notes.add(req.auth!.userId, id, parseBody(addNoteSchema, body));
  }

  @Delete(':id/notes/:noteId')
  @HttpCode(204)
  async noteRemove(@Param('id') id: string, @Param('noteId') noteId: string, @Req() req: AppRequest) {
    await this.notes.remove(req.auth!.userId, id, noteId);
  }

  @Get(':id/plan')
  plan(@Param('id') id: string, @Req() req: AppRequest) {
    return this.bookings.getPlan(req.auth!.userId, id);
  }

  @Put(':id/plan')
  setPlan(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    const { planId } = parseBody(setPlanSchema, body);
    return this.bookings.setPlan(req.auth!.userId, id, planId);
  }

  @Post(':id/join')
  @HttpCode(201)
  join(@Param('id') id: string, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.bookings.join(req.auth!.userId, id);
  }
}
