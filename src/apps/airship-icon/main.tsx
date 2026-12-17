import { createAirshipApp } from '@airship/app-kit'
import { app } from './app'
import AirshipIconApp from './AirshipIconApp'

createAirshipApp({ meta: app, component: AirshipIconApp })
