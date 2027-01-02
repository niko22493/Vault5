import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { password, username } from '../../config.ts';
import { ApiError, notFound } from '../../errors.ts';
import { t } from '../../i18n.ts';
import type { User } from '../../store.ts';
import type { Context } from '../context.ts';
import { idArray, idOf } from '../schemas.ts';

const role = z.enum(['admin', 'user']);
const permissions = z
  .object({ maxAge: z.number().int().min(3).max(18).nullable(), hiddenGames: idArray })
  .partial();

/** Cuentas y lo que puede ver cada una. */
export function userRoutes(admin: FastifyInstance, { store, consoles, hash }: Context): void {
  const toAdminUser = (user: User) => ({
    ...user,
    hiddenGames: store.users.hiddenGames(user.id),
  });
  const setPermissions = (id: string, input: z.infer<typeof permissions>) => {
    if (input.maxAge !== undefined) store.users.update(id, { maxAge: input.maxAge });
    if (input.hiddenGames) store.users.setHiddenGames(id, input.hiddenGames);
    return toAdminUser(store.users.get(id) as User);
  };
  admin.get('/users', () => store.users.list().map(toAdminUser));
  admin.post('/users', (request, reply) => {
    const input = permissions.extend({ username, password, role }).strict().parse(request.body);
    if (store.users.find(input.username)) {
      throw new ApiError(409, 'USER_EXISTS', t`Ya hay una cuenta con ese nombre.`);
    }
    const user = store.users.create(input.username, hash(input.password), input.role);
    return reply.code(201).send(setPermissions(user.id, input));
  });
  const userOf = (request: { params: unknown }): User => {
    const user = store.users.get(idOf(request));
    if (!user) throw notFound(t`La cuenta`);
    return user;
  };
  const keepOneAdmin = (user: User) => {
    if (user.role === 'admin' && store.users.countAdmins() < 2) {
      throw new ApiError(409, 'LAST_ADMIN', t`Tiene que quedar al menos un administrador.`);
    }
  };
  admin.patch('/users/:id', (request) => {
    const user = userOf(request);
    const input = permissions
      .extend({ password: password.optional(), role: role.optional() })
      .strict()
      .parse(request.body);
    if (input.role === 'user') keepOneAdmin(user);
    store.users.update(user.id, {
      ...(input.role ? { role: input.role } : {}),
      ...(input.password ? { passwordHash: hash(input.password) } : {}),
    });
    return setPermissions(user.id, input);
  });
  admin.delete('/users/:id', (request, reply) => {
    const user = userOf(request);
    keepOneAdmin(user);
    const before = store.devices.list();
    store.users.delete(user.id);
    const left = new Set(store.devices.list().map((device) => device.id));
    for (const device of before) if (!left.has(device.id)) consoles.forget(device.id);
    return reply.code(204).send();
  });
}
