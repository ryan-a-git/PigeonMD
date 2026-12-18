export class PigeonMDError extends Error {
  readonly status: number

  constructor(message: string, status = 400) {
    super(message)
    this.name = 'PigeonMDError'
    this.status = status
  }
}

export function notFound(what: string): PigeonMDError {
  return new PigeonMDError(`${what} not found`, 404)
}
