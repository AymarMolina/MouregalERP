-- Reversa de 0018: quita el valor 'recepcion' del enum rol_usuario.
-- Postgres no borra valores de un enum: se recrea el tipo. Falla a propósito si
-- queda algún usuario con rol recepcion (cámbiale el rol antes).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM usuarios WHERE rol = 'recepcion') THEN
    RAISE EXCEPTION 'Hay usuarios con rol recepcion: cámbiales el rol antes de revertir';
  END IF;
END $$;
ALTER TYPE "public"."rol_usuario" RENAME TO "rol_usuario_old";
CREATE TYPE "public"."rol_usuario" AS ENUM('admin', 'vendedora', 'produccion', 'almacen', 'delivery');
ALTER TABLE "usuarios" ALTER COLUMN "rol" TYPE "public"."rol_usuario" USING "rol"::text::"public"."rol_usuario";
DROP TYPE "public"."rol_usuario_old";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1797263806420;
