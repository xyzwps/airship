import { createFluytApp } from '@fluyt/app-kit'
import { app } from './app'
import DagogoApp from './DagogoApp'

createFluytApp({ meta: app, component: DagogoApp })
