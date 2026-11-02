import { createParamDecorator, ExecutionContext, Logger} from '@nestjs/common';

export const UserTag = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const logger = new Logger();
  const request = ctx.switchToHttp().getRequest();
  const raw = request.headers['x-user-tag'];
  logger.log(`this is the request sender ${raw}`);
  return Array.isArray(raw) ? raw[0] : raw ?? '';
});