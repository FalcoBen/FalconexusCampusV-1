import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module.js';
import { PrismaExceptionFilter } from './common/prisma-exception.filter.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);

  if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);

  app.enableCors({
    origin: new URL(config.getOrThrow<string>('FRONTEND_REDIRECT_URL')).origin,
    credentials: true,
  });

  app.use(cookieParser());
  app.useGlobalFilters(
    new PrismaExceptionFilter(app.get(HttpAdapterHost).httpAdapter),
  );
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // app.setGlobalPrefix('api', {
  //   exclude: [{ path: 'internal/(.*)', method: RequestMethod.ALL }],
  // });
  app.setGlobalPrefix('api');

  const port = Number(config.get<string>('AUTH_PORT') ?? 3333);
  console.log("port taken is ======> ", port);
  await app.listen(port, '0.0.0.0');
  console.log(`Auth service listening on http://0.0.0.0:${port} (prefix: /api)`);
}
void bootstrap();