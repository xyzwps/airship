import { createFluytApp } from '@fluyt/app-kit'
import { app } from './app'
import AlbedoApp from './AlbedoApp'

createFluytApp({ meta: app, component: AlbedoApp })
