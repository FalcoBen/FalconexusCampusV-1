import { Module } from '@nestjs/common';
import { SeedClient } from './seed-client.service.js';


@Module({
  providers: [SeedClient],
  exports: [SeedClient],
})
export class SeedingModule {}
