import { Module } from '@nestjs/common';
import { InventarioModule } from '../inventario/inventario.module';
import { ClubPublicoController } from './club-publico.controller';
import { ClubRateLimiter } from './club-rate-limiter';
import { ClubController } from './club.controller';
import { ClubService } from './club.service';

@Module({
  imports: [InventarioModule],
  controllers: [ClubPublicoController, ClubController],
  providers: [ClubService, ClubRateLimiter],
})
export class ClubModule {}
