export const SUBBOT_SHARED_ENV_KEYS = [
  'BOT_NAME',
  'BOT_NAME2',
  'OWNER_NUMBER',
  'PREFIXES',
  'BOT_LINK',
  'BANNER_URL',
  'MENU_GIF_URL',
  'CHANNEL_ID',
  'CHANNEL_NAME',
  'TIMEZONE',
  'STICKER_PACK',
  'STICKER_AUTHOR',
  'STICKER_AUDIO_MAX',
  'DOWNLOAD_MAX_MB',
  'EVOGB_API_KEY',
  'RAYLAIS_API_KEY',
  'LEMPI_API_KEY',
  'OPENROUTER_API_KEY',
  'OPENROUTER_URL',
  'OPENROUTER_MODEL',
  'OPENROUTER_MAX_TOKENS',
  'OPENROUTER_MAX_TOOL_ROUNDS',
]

export function sharedSubBotEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {}
  for (const key of SUBBOT_SHARED_ENV_KEYS) {
    const value = source[key]
    if (value !== undefined && value !== '') env[key] = value
  }
  return env
}
