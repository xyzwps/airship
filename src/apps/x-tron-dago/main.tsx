import { createXTronApp } from '@x-tron/app-kit'
import { app } from './app'
import DagogoApp from './DagogoApp'

createXTronApp({ meta: app, component: DagogoApp })
