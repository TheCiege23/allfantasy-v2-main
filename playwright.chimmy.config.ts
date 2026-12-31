import config from './playwright.config'

// The general warm list compiles dozens of unrelated screens and can restart
// the dev server mid-login. Give this suite its own process and warm set.
process.env.E2E_WARM_ROUTES = '/api/auth/csrf,/api/auth/session,/api/chat/chimmy'
export default config
