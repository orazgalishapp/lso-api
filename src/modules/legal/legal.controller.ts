import { Controller, Get, Inject, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { LegalService, toApiDocument } from './legal.service.js';

@Controller('v1/legal')
export class LegalController {
  constructor(@Inject(LegalService) private readonly legal: LegalService) {}

  @Get('documents')
  async list(@Query('kind') kind: string | string[] | undefined, @Res({ passthrough: true }) res: Response) {
    const kinds = kind === undefined ? undefined : Array.isArray(kind) ? kind : [kind];
    const docs = await this.legal.current(kinds);
    res.setHeader('Cache-Control', 'public, max-age=300');
    return { items: docs.map(toApiDocument) };
  }
}
