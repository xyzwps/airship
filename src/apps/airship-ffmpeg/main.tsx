import { createAirshipApp } from '@airship/app-kit'
import { app } from './app'
import VcpApp from './VcpApp'

createAirshipApp({ meta: app, component: VcpApp })
