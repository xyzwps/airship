import { createAirshipApp } from '@airship/app-kit'
import { app } from './app'
import LifeApp from './LifeApp'

createAirshipApp({ meta: app, component: LifeApp })
