import { Injectable, NestInterceptor, ExecutionContext, CallHandler, Logger } from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap, catchError } from 'rxjs/operators';
import * as crypto from 'crypto';

@Injectable()
export class RequestLoggingInterceptor implements NestInterceptor {
    private readonly logger = new Logger('HTTP');

    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
        const contextType = context.getType();
        const id = crypto.randomUUID().slice(0, 8);
        const startedAt = Date.now();

        // Handle HTTP (REST API) Requests
        if (contextType === 'http') {
            const request = context.switchToHttp().getRequest();
            const response = context.switchToHttp().getResponse();

            const method = request.method;
            const url = request.originalUrl || request.url;
            const ip = request.ip || request.headers['x-forwarded-for'] || 'unknown';
            const userAgent = request.headers['user-agent'] || 'unknown';
            const userTag = request.headers['x-user-tag'] ? `${request.headers['x-user-tag']}` : 'none';
            
            const query = request.query && Object.keys(request.query).length ? JSON.stringify(request.query) : null;
            const body = request.body && Object.keys(request.body).length ? JSON.stringify(request.body) : null;

            // Log Request Details
            this.logger.log(`\n┌── [REQ:${id}] ${method} ${url}`);
            this.logger.log(`├── Client IP   : ${ip}`);
            this.logger.log(`├── User-Tag    : ${userTag}`);
            this.logger.log(`├── User-Agent  : ${userAgent}`);
            if (query) this.logger.log(`├── Query       : ${query}`);
            if (body)  this.logger.log(`├── Body        : ${body}`);
            this.logger.log(`└── ----------------------------------------`);

            return next.handle().pipe(
                tap(() => {
                    const duration = Date.now() - startedAt;
                    const statusCode = response.statusCode;
                    this.logger.log(`┌── [RES:${id}] ${method} ${url}`);
                    this.logger.log(`├── Status      : ${statusCode}`);
                    this.logger.log(`└── Duration    : ${duration}ms\n`);
                }),
                catchError((error) => {
                    const duration = Date.now() - startedAt;
                    const status = error.status || 500;
                    this.logger.error(`┌── [ERR:${id}] ${method} ${url}`);
                    this.logger.error(`├── Status      : ${status}`);
                    this.logger.error(`├── Message     : ${error.message}`);
                    this.logger.error(`└── Duration    : ${duration}ms\n`);
                    throw error;
                }),
            );
        } 
        
        // Handle WebSocket Requests (Gateway)
        else if (contextType === 'ws') {
            const data = context.switchToWs().getData();
            const pattern = context.switchToWs().getPattern();

            this.logger.log(`┌── [WS:${id}] Pattern: "${pattern}"`);
            this.logger.log(`└── Data        : ${JSON.stringify(data)}\n`);
            return next.handle();
        }

        return next.handle();
    }
}