import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module.js';
import { PrismaExceptionFilter } from './common/prisma-exception.filter.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  if(process.env.NODE_ENV === 'production')
      app.getHttpAdapter().getInstance().set('trust proxy', 1);
  
  app.enableCors({
    origin: process.env.FRONTEND_REDIRECT_URL,
    credentials : true,
  })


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
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();

  const port = process.env.AUTH_PORT ?? 3333;
  await app.listen(port, '0.0.0.0');
}

void bootstrap();
