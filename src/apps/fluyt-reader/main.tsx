import { createFluytApp } from '@fluyt/app-kit'
import { app } from './app'
import BooksApp from './BooksApp'

createFluytApp({ meta: app, component: BooksApp })
