import { MultiServerController } from './controller.ts'

let controller: MultiServerController | null = null
let starting: Promise<MultiServerController> | null = null

export async function getMultiServerController(): Promise<MultiServerController> {
  if (controller) return controller
  if (!starting) {
    starting = (async () => {
      const instance = new MultiServerController()
      await instance.start()
      controller = instance
      return instance
    })()
  }
  try {
    return await starting
  } catch (error) {
    starting = null
    controller = null
    throw error
  }
}

export async function stopMultiServerController(): Promise<void> {
  const instance = controller
  controller = null
  starting = null
  if (instance) await instance.shutdown()
}

export function multiServerControllerRunning(): boolean {
  return Boolean(controller)
}
