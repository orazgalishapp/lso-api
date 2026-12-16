import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { type AppRequest, clientIp } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { AdminGuard } from '../admin/admin.guard.js';
import { AdminService } from '../admin/admin.service.js';
import { SessionGuard } from '../auth/session.guard.js';
import { ClubService, clubReplySchema, clubTtsSchema } from './club.service.js';
import {
  ContentService,
  gameRequestSchema,
  gameResultSchema,
  importBooksSchema,
  reportSchema,
  reportsQuerySchema,
  resolveReportSchema,
  storyRequestSchema,
} from './content.service.js';

/** Games and stories (vault `07 Игры и истории`): AI through the gateway, the saved library, books, results, reports. */
@Controller('v1')
@UseGuards(SessionGuard)
export class ContentController {
  constructor(@Inject(ContentService) private readonly content: ContentService) {}

  @Post('games')
  @HttpCode(200)
  game(@Body() body: unknown, @Req() req: AppRequest) {
    return this.content.game(req.auth!.userId, parseBody(gameRequestSchema, body));
  }

  @Post('stories')
  @HttpCode(200)
  story(@Body() body: unknown, @Req() req: AppRequest) {
    return this.content.story(req.auth!.userId, parseBody(storyRequestSchema, body));
  }

  @Get('me/books')
  books(@Req() req: AppRequest) {
    return this.content.books(req.auth!.userId);
  }

  @Post('me/books/import')
  @HttpCode(200)
  importBooks(@Body() body: unknown, @Req() req: AppRequest) {
    return this.content.importBooks(req.auth!.userId, parseBody(importBooksSchema, body));
  }

  @Delete('me/books/:id')
  @HttpCode(204)
  async removeBook(@Param('id') id: string, @Req() req: AppRequest) {
    await this.content.removeBook(req.auth!.userId, id);
  }

  @Get('me/game-results')
  async recentGames(@Req() req: AppRequest) {
    return { items: await this.content.recentGames(req.auth!.userId) };
  }

  @Post('me/game-results')
  @HttpCode(200)
  gameResult(@Body() body: unknown, @Req() req: AppRequest) {
    return this.content.gameResult(req.auth!.userId, parseBody(gameResultSchema, body));
  }

  @Post('content-reports')
  @HttpCode(201)
  report(@Body() body: unknown, @Req() req: AppRequest) {
    return this.content.report(req.auth!.userId, parseBody(reportSchema, body));
  }
}

/** The speaking club: the AI partner's turn and the partner's voice. Signed-in only (nobody else spends the AI or voice budget). */
@Controller('v1/club')
@UseGuards(SessionGuard)
export class ClubController {
  constructor(@Inject(ClubService) private readonly club: ClubService) {}

  @Post('reply')
  @HttpCode(200)
  reply(@Body() body: unknown, @Req() req: AppRequest) {
    return this.club.reply(req.auth!.userId, parseBody(clubReplySchema, body));
  }

  /** 200 audio/mpeg, or 204 with `x-tts-fallback: <reason>` — the site then uses the browser's own voice. */
  @Post('tts')
  async tts(@Body() body: unknown, @Req() req: AppRequest, @Res() res: Response) {
    const r = await this.club.voice(req.auth!.userId, parseBody(clubTtsSchema, body));
    if ('audio' in r) {
      res.status(200).set({ 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, max-age=3600' }).send(r.audio);
    } else {
      res.status(204).set('x-tts-fallback', r.fallback).end();
    }
  }
}

/** The methodologist's queue of reported games and stories. Admin role + admin session; every decision is logged. */
@Controller('v1/admin')
@UseGuards(SessionGuard, AdminGuard)
export class ContentAdminController {
  constructor(
    @Inject(ContentService) private readonly content: ContentService,
    @Inject(AdminService) private readonly admin: AdminService,
  ) {}

  @Get('content-reports')
  reports(@Query() q: unknown, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.content.adminReports(parseBody(reportsQuerySchema, q));
  }

  @Post('content-reports/:id/resolve')
  @HttpCode(200)
  async resolve(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    const input = parseBody(resolveReportSchema, body);
    const { before, item } = await this.content.resolveReport(req.auth!.userId, id, input);
    await this.admin.log({ adminId: req.auth!.userId, ip: clientIp(req) }, 'content_report.resolve', null, { reportId: id, contentId: item.contentId, before, after: item.status });
    return item;
  }
}
