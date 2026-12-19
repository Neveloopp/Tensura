export type PairingErrorInfo = {
  code: number
  permanent: boolean
  message: string
}

// Extrae el número vinculado desde creds.json (me.id suele venir como
// "<numero>:<dispositivo>@s.whatsapp.net") para poder re-vincular por código
// sin pedir de nuevo el número cuando la sesión principal queda inválida.
export function phoneFromCreds(creds: unknown): string {
  const me = (creds as any)?.me
  const raw = String(me?.id || me?.lid || '').split('@')[0].split(':')[0]
  const digits = raw.replace(/\D/g, '')
  return digits.length >= 7 && digits.length <= 15 ? digits : ''
}

// Baileys guarda `me` y `pairingCode` en creds mientras se vincula por código,
// aunque `registered` siga en false. Al iniciar una conexión nueva hay que
// limpiar ese estado pendiente para no confundirlo con una sesión vinculada.
export function clearPendingPairingCreds(creds: unknown): boolean {
  const target = creds as any
  if (!target || target.registered) return false
  let changed = false
  if (Object.prototype.hasOwnProperty.call(target, 'pairingCode')) {
    delete target.pairingCode
    changed = true
  }
  if (target.me) {
    delete target.me
    changed = true
  }
  return changed
}

export function describePairingError(error: unknown): PairingErrorInfo {
  const input = error as any
  const statusCode = Number(
    input?.output?.statusCode ||
      input?.output?.payload?.statusCode ||
      input?.statusCode ||
      input?.data?.statusCode ||
      0
  )
  const code =
    statusCode ||
    (typeof input?.data === 'number' && Number.isFinite(input.data) ? Number(input.data) : 0)
  const raw = String(
    input?.output?.payload?.message ||
      input?.output?.payload?.error ||
      input?.data?.message ||
      input?.data?.error ||
      input?.message ||
      ''
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220)
  const lower = raw.toLowerCase()

  if (code === 429 || /rate[-_ ]?overlimit|too many|rate.?limit|flood/.test(lower)) {
    return {
      code,
      permanent: false,
      message:
        'WhatsApp limitó temporalmente las solicitudes de vinculación. Espera unos minutos y genera un código nuevo.',
    }
  }

  if (code === 408 || /timeout|timed out|tiempo agotado/.test(lower)) {
    return {
      code,
      permanent: false,
      message: 'WhatsApp no respondió a tiempo. Genera un código nuevo e inténtalo otra vez.',
    }
  }

  if (code >= 500 && code <= 599) {
    return {
      code,
      permanent: false,
      message: 'WhatsApp tuvo un problema temporal. Genera un código nuevo en unos minutos.',
    }
  }

  if (
    code === 400 ||
    code === 401 ||
    code === 403 ||
    code === 404 ||
    code === 405 ||
    code === 409 ||
    code === 411 ||
    code === 422 ||
    code === 428 ||
    /bad[-_ ]?request|companion_hello|refused|rejected|invalid|not[-_ ]?authorized|forbidden/.test(
      lower
    )
  ) {
    return {
      code,
      permanent: true,
      message:
        'WhatsApp rechazó la solicitud de vinculación. Verifica que el número sea correcto y vuelve a intentarlo con un código nuevo.',
    }
  }

  return {
    code,
    permanent: false,
    message: raw
      ? `No se pudo generar el código de vinculación: ${raw}`
      : 'No se pudo generar el código de vinculación. Genera un código nuevo e inténtalo otra vez.',
  }
}
