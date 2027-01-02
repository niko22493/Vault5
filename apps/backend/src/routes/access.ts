import type { ConsoleAccess, LoginRequest, LoginRequestState } from '@vault5/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiError } from '../errors.ts';
import { t } from '../i18n.ts';
import type { User } from '../store.ts';
import type { Context } from './context.ts';
import { text } from './schemas.ts';

const credentials = z.object({ username: text(40), password: z.string().max(200) });
const deviceName = text(60).min(1);

/** Entrar con usuario y contraseña o con un código, desde el panel o desde la consola. */
export function accessRoutes(
  server: FastifyInstance,
  { store, auth, loginRequests }: Context,
): void {
  const grantAccess = (user: User, name: string): ConsoleAccess => ({
    token: store.devices.create(name, user.id),
    username: user.username,
  });

  // Sesión del panel. La consola no la usa: su acceso no caduca y no da permisos de administrador.
  server.post('/api/v1/login', async (request) => {
    const input = credentials.parse(request.body);
    const user = await auth.login(request.ip, input.username, input.password);
    return { token: auth.startSession(user), username: user.username, role: user.role };
  });
  server.get('/api/v1/session', (request) => {
    const { user } = auth.requireSession(request);
    return { username: user.username, role: user.role };
  });
  server.delete('/api/v1/session', (request, reply) => {
    store.users.deleteSession(auth.requireSession(request).token);
    return reply.code(204).send();
  });

  server.post('/api/v1/console/login', async (request): Promise<ConsoleAccess> => {
    const input = credentials.extend({ deviceName }).parse(request.body);
    const user = await auth.login(request.ip, input.username, input.password);
    return grantAccess(user, input.deviceName);
  });
  server.post('/api/v1/console/login-requests', (request, reply) => {
    const input = z.object({ deviceName }).parse(request.body);
    const created: LoginRequest = loginRequests.create(request.ip, input.deviceName);
    return reply.code(201).send(created);
  });
  // El secreto va en el cuerpo para que no acabe en ningún registro de direcciones.
  server.post('/api/v1/console/login-requests/claim', (request): LoginRequestState => {
    const { id } = z.object({ id: z.string().max(100) }).parse(request.body);
    // Entre la aprobación y la entrega se pudo borrar la cuenta.
    return loginRequests.claim(id, (user, name) => {
      if (!store.users.get(user.id))
        throw new ApiError(401, 'UNAUTHORIZED', t`La cuenta ya no existe.`);
      return grantAccess(user, name);
    });
  });

  // La página que abre el QR. Cualquier cuenta puede conectar sus propias consolas.
  const pendingLogin = (request: FastifyRequest) => {
    const { user } = auth.requireSession(request);
    const attempts = `codigo:${user.id}`;
    auth.limiter.assertAllowed(attempts);
    const { code } = z.object({ code: z.string().max(20) }).parse(request.params);
    const pending = loginRequests.find(code);
    if (!pending) {
      auth.limiter.fail(attempts);
      throw new ApiError(404, 'INVALID_CODE', t`El código no es válido o ha caducado.`);
    }
    return { user, pending };
  };
  server.get('/api/v1/login-requests/:code', (request) => ({
    deviceName: pendingLogin(request).pending.deviceName,
  }));
  server.post('/api/v1/login-requests/:code', (request, reply) => {
    const { user, pending } = pendingLogin(request);
    const { approve } = z.object({ approve: z.boolean() }).parse(request.body);
    pending.answer = approve ? user : false;
    return reply.code(204).send();
  });
}
