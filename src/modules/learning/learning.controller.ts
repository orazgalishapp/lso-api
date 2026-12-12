import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { AppRequest } from '../../common/http.js';
import { parseBody } from '../../common/validation.js';
import { SessionGuard } from '../auth/session.guard.js';
import { answerSchema, LevelTestService } from './level-test.service.js';
import { activitySchema, ProgressService } from './progress.service.js';
import { addMistakeSchema, addWordSchema, reviewSchema, WordsService, wordsQuerySchema } from './words.service.js';

/** Student learning: level test, my words, my mistakes, progress. */
@Controller('v1')
@UseGuards(SessionGuard)
export class LearningController {
  constructor(
    @Inject(LevelTestService) private readonly test: LevelTestService,
    @Inject(WordsService) private readonly words: WordsService,
    @Inject(ProgressService) private readonly progress: ProgressService,
  ) {}

  @Post('level-test')
  @HttpCode(200)
  startTest(@Req() req: AppRequest) {
    return this.test.start(req.auth!.userId);
  }

  @Get('level-test')
  currentTest(@Req() req: AppRequest) {
    return this.test.current(req.auth!.userId);
  }

  @Post('level-test/:id/answers')
  @HttpCode(200)
  answer(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    return this.test.answer(req.auth!.userId, id, parseBody(answerSchema, body));
  }

  @Get('me/words')
  listWords(@Query() q: unknown, @Req() req: AppRequest) {
    return this.words.list(req.auth!.userId, parseBody(wordsQuerySchema, q));
  }

  @Post('me/words')
  @HttpCode(201)
  addWord(@Body() body: unknown, @Req() req: AppRequest) {
    return this.words.add(req.auth!.userId, parseBody(addWordSchema, body));
  }

  @Post('me/words/:id/review')
  @HttpCode(200)
  review(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    return this.words.review(req.auth!.userId, id, parseBody(reviewSchema, body).grade);
  }

  @Delete('me/words/:id')
  @HttpCode(204)
  async removeWord(@Param('id') id: string, @Req() req: AppRequest) {
    await this.words.remove(req.auth!.userId, id);
  }

  @Get('me/mistakes')
  mistakes(@Req() req: AppRequest) {
    return this.words.mistakes(req.auth!.userId);
  }

  @Post('me/mistakes')
  @HttpCode(201)
  addMistake(@Body() body: unknown, @Req() req: AppRequest) {
    return this.words.addMistake(req.auth!.userId, parseBody(addMistakeSchema, body));
  }

  @Delete('me/mistakes/:id')
  @HttpCode(204)
  async removeMistake(@Param('id') id: string, @Req() req: AppRequest) {
    await this.words.removeMistake(req.auth!.userId, id);
  }

  @Get('me/progress')
  getProgress(@Req() req: AppRequest) {
    return this.progress.get(req.auth!.userId);
  }

  @Post('me/activity')
  @HttpCode(200)
  activity(@Body() body: unknown, @Req() req: AppRequest) {
    return this.progress.record(req.auth!.userId, parseBody(activitySchema, body));
  }
}
