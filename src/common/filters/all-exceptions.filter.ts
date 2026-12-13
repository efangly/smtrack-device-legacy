import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    let status =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';

    if (exception instanceof Error) {
      message = exception.message;
    }

    if (exception instanceof HttpException) {
      if (typeof exception.getResponse() === 'object') {
        message = exception.getResponse()['message'];
      } else {
        message = exception.getResponse().toString();
      }
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      switch (exception.code) {
        case 'P2002':
          message = `${exception.code}: The value for field '${exception.meta?.target}' already exists`;
          status = HttpStatus.CONFLICT;
          break;
        case 'P2003':
          message = `${exception.code}: Foreign key constraint failed`;
          status = HttpStatus.BAD_REQUEST;
          break;
        case 'P2024': // Record not found
          message = `${exception.code}: Timed out fetching a new connection from the connection pool`;
          status = HttpStatus.INTERNAL_SERVER_ERROR;
          break;
        case 'P2025': // Record not found
          message = `${exception.code}: The requested resource was not found`;
          status = HttpStatus.NOT_FOUND;
          break;
        default:
          message = `PrismaError: ${exception.code}`;
          status = HttpStatus.INTERNAL_SERVER_ERROR;
          break;
      }
    }
    if (status >= 500) {
      this.logger.error(
        `HTTP ${status} ${ctx.getRequest()?.method} ${ctx.getRequest()?.url}: ${message}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    } else if (status >= 400) {
      if (status !== 401) {
        this.logger.warn(
          `HTTP ${status} ${ctx.getRequest()?.method} ${ctx.getRequest()?.url}: ${message}`,
        );
      }
    }
    // ข้อความของ error ที่ไม่ได้ตั้งใจโยน (Prisma ฯลฯ) มีรายละเอียดภายใน — เก็บไว้ใน log อย่างเดียว
    if (status >= 500 && !(exception instanceof HttpException)) {
      message = 'Internal server error';
    }
    response.status(status).json({
      message: message,
      success: false,
      data: null,
      traceStack:
        process.env.NODE_ENV === 'development' && exception instanceof Error
          ? exception.stack
          : undefined,
    });
  }
}
