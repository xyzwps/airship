import { createAirshipApp } from '@airship/app-kit'
import { app } from './app'
import AlbedoApp from './AlbedoApp'

createAirshipApp({ meta: app, component: AlbedoApp })
