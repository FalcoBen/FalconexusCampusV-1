import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { RequestMethod, ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);

  if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1); // need to test it

  app.enableCors({
    origin: new URL(config.getOrThrow<string>('FRONTEND_REDIRECT_URL')).origin,
    credentials: true,
  });

  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.setGlobalPrefix('api', {
    exclude: [{ path: 'internal/(.*)', method: RequestMethod.ALL }],
  });

  const port = Number(config.get<string>('PORT') ?? 3333);
  await app.listen(port, '0.0.0.0');
  console.log(`Auth service listening on http://0.0.0.0:${port} (prefix: /api)`);
}
void bootstrap();