import { MultiServerController, type ControllerHooks } from './controller.ts'

let controller: MultiServerController | null = null
let starting: Promise<MultiServerController> | null = null

export async function getMultiServerController(
  hooks?: ControllerHooks
): Promise<MultiServerController> {
  if (controller) {
    if (hooks) controller.setHooks(hooks)
    return controller
  }
  if (!starting) {
    starting = (async () => {
      const instance = new MultiServerController({ hooks })
      await instance.start()
      controller = instance
      return instance
    })()
  }
  try {
    const instance = await starting
    if (hooks) instance.setHooks(hooks)
    return instance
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

export function getRunningMultiServerController(): MultiServerController | null {
  return controller
}
