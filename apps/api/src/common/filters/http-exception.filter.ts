import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { ZodError, defaultErrorMap, type ZodIssue } from 'zod';

/** "nombreReceptor" → "nombre receptor"; "items.0.cantidad" → "cantidad". */
function campo(issue: ZodIssue): string {
  const ultimo = [...issue.path].reverse().find((p) => typeof p === 'string');
  return ultimo
    ? ultimo.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
    : 'dato';
}

/**
 * Mensaje en español de un error de zod. Si el esquema trae su propio mensaje
 * (los refine y los .min(1, '…') del proyecto), se usa tal cual; si es el
 * genérico en inglés de zod, se arma uno en español con el nombre del campo.
 */
export function textoIssue(issue: ZodIssue): string {
  const generico = defaultErrorMap(issue, {
    defaultError: issue.message,
    data: undefined,
  }).message;
  if (issue.message !== generico) return issue.message;
  const c = campo(issue);
  switch (issue.code) {
    case 'invalid_type':
      return issue.received === 'undefined' || issue.received === 'null'
        ? `Falta ${c}`
        : `${c}: valor no válido`;
    case 'too_small':
      if (issue.type === 'string')
        return Number(issue.minimum) <= 1
          ? `Falta ${c}`
          : `${c}: mínimo ${issue.minimum} caracteres`;
      if (issue.type === 'array')
        return `${c}: agrega al menos ${issue.minimum}`;
      return `${c} debe ser ${issue.inclusive ? 'al menos' : 'mayor que'} ${issue.minimum}`;
    case 'too_big':
      if (issue.type === 'string')
        return `${c}: máximo ${issue.maximum} caracteres`;
      if (issue.type === 'array') return `${c}: máximo ${issue.maximum}`;
      return `${c} no puede pasar de ${issue.maximum}`;
    case 'invalid_string':
      return issue.validation === 'email'
        ? 'El correo no es válido'
        : `${c} no tiene un formato válido`;
    case 'invalid_enum_value':
      return `${c}: opción no válida`;
    default:
      return `${c} no es válido`;
  }
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();

    if (exception instanceof ZodError) {
      response.status(HttpStatus.BAD_REQUEST).json({
        code: 'VALIDATION_ERROR',
        // El motivo real (los 3 primeros) para que la pantalla lo muestre, no "Datos inválidos".
        message:
          [...new Set(exception.issues.map(textoIssue))]
            .slice(0, 3)
            .join('. ') || 'Datos inválidos',
        details: exception.flatten(),
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const message =
        typeof body === 'string'
          ? body
          : ((body as { message?: string }).message ?? exception.message);
      response.status(status).json({
        code: HttpStatus[status] ?? 'ERROR',
        message,
        details: typeof body === 'object' ? body : undefined,
      });
      return;
    }

    this.logger.error(exception);
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      code: 'INTERNAL_ERROR',
      message: 'Error interno',
    });
  }
}
