import { expect, it } from 'vitest';
import { jobsOfGame, type QueueJob } from './queue-job.ts';

const job = (id: string, gameId: string, profileId = 'p') =>
  ({ id, gameId, profileId, receivedBytes: 0 }) as QueueJob;

it('solo da una lista nueva si cambia alguna descarga del juego', () => {
  const queue = { snapshot: [job('1', 'a'), job('2', 'b'), job('3', 'a', 'otro')] };
  const read = jobsOfGame(queue, 'a', 'p');
  const first = read();
  expect(first.map(({ id }) => id)).toEqual(['1']);

  // Avanza la de otro juego.
  queue.snapshot = queue.snapshot.map((item) =>
    item.id === '2' ? { ...item, receivedBytes: 5 } : item,
  );
  expect(read()).toBe(first);

  queue.snapshot = queue.snapshot.map((item) =>
    item.id === '1' ? { ...item, receivedBytes: 5 } : item,
  );
  const second = read();
  expect(second).not.toBe(first);
  expect(second[0]?.receivedBytes).toBe(5);

  queue.snapshot = [...queue.snapshot, job('4', 'a')];
  expect(read().map(({ id }) => id)).toEqual(['1', '4']);
  queue.snapshot = [];
  expect(read()).toEqual([]);
});
