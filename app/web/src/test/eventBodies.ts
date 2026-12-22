const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * A posted event body without its client id (offline queue). Every event POST must carry one, so
 * a body without a UUID `id` throws: the tests then compare the rest as before.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function eventBody(request: Request): Promise<any> {
  const { id, ...body } = JSON.parse(await request.text()) as Record<string, unknown>;
  if (typeof id !== 'string' || !UUID.test(id)) throw new Error(`event posted without a client id`);
  return body;
}

/** Like `eventBody`, for a mock that also sees event POSTs made outside the queue (a potrero
 * move from the profile), which carry no id. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function eventBodyMaybeQueued(request: Request): Promise<any> {
  const body = JSON.parse(await request.text()) as Record<string, unknown>;
  delete body.id;
  return body;
}
