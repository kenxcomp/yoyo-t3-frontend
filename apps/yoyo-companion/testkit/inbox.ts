import * as Effect from "effect/Effect";

export function inbox<A>() {
  const items: A[] = [];
  const waiters: Array<(item: A) => void> = [];
  return {
    push(item: A) {
      const waiter = waiters.shift();
      if (waiter) waiter(item);
      else items.push(item);
    },
    take: Effect.callback<A>((resume) => {
      const item = items.shift();
      if (item !== undefined) {
        resume(Effect.succeed(item));
        return;
      }
      const waiter = (value: A) => resume(Effect.succeed(value));
      waiters.push(waiter);
      return Effect.sync(() => {
        const index = waiters.indexOf(waiter);
        if (index >= 0) waiters.splice(index, 1);
      });
    }),
  };
}
