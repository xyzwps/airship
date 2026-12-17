import { createAirshipApp } from '@airship/app-kit'
import { app } from './app'
import BooksApp from './BooksApp'

createAirshipApp({ meta: app, component: BooksApp })
