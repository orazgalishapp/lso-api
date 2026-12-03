import { Controller, Get, Inject, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { parseBody } from '../../common/validation.js';
import { TariffsService } from './tariffs.service.js';

const query = z.object({ audience: z.enum(['individual', 'business']).optional() });

@Controller('v1/tariffs')
export class TariffsController {
  constructor(@Inject(TariffsService) private readonly tariffs: TariffsService) {}

  @Get()
  async list(@Query() q: unknown, @Res({ passthrough: true }) res: Response) {
    const { audience } = parseBody(query, q);
    res.setHeader('Cache-Control', 'public, max-age=300');
    return { items: await this.tariffs.list(audience) };
  }
}
