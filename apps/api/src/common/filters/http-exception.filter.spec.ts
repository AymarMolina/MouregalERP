import { z } from 'zod';
import { textoIssue } from './http-exception.filter';

const mensajes = (schema: z.ZodTypeAny, dato: unknown) =>
  (schema.safeParse(dato) as z.SafeParseError<unknown>).error.issues.map(
    textoIssue,
  );

describe('textoIssue', () => {
  it('respeta los mensajes propios del esquema', () => {
    const s = z.object({
      fecha: z.string().refine(() => false, 'Ese día no existe en ese mes'),
    });
    expect(mensajes(s, { fecha: '31/02' })).toEqual([
      'Ese día no existe en ese mes',
    ]);
  });

  it('traduce los genéricos de zod con el nombre del campo', () => {
    const s = z.object({
      nombreReceptor: z.string().min(1),
      cantidad: z.number().min(1),
      email: z.string().email(),
      telefono: z.string(),
    });
    expect(
      mensajes(s, { nombreReceptor: '', cantidad: 0, email: 'x' }),
    ).toEqual([
      'Falta nombre receptor',
      'cantidad debe ser al menos 1',
      'El correo no es válido',
      'Falta telefono',
    ]);
  });
});
