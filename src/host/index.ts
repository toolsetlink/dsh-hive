import { hiveProjectionDefinition } from './hive'

export const name = 'dsh-hive-link'

export const inject = ['sessionProjections']

interface ProjectionHost {
  sessionProjections: {
    register(definition: unknown): unknown
  }
  logger?: {
    error(...args: unknown[]): void
    warn?(...args: unknown[]): void
  }
}

export function apply(ctx: ProjectionHost): void {
  try {
    const registration = ctx.sessionProjections.register(hiveProjectionDefinition)
    if (registration !== null && (typeof registration === 'object' || typeof registration === 'function')) {
      const thenable = registration as { then?: unknown }
      if (typeof thenable.then === 'function') {
        void Promise.resolve(registration).then(undefined, (error: unknown) => {
          ctx.logger?.error?.('dsh-hive-link: failed to register the hive projection', error)
        })
      }
    }
  } catch (error) {
    ctx.logger?.error?.('dsh-hive-link: failed to register the hive projection', error)
  }
}
