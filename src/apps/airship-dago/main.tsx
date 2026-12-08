import { createAirshipApp } from '@airship/sdk'
import { entry } from './entry'

// the title bar is Dago's own (SH-037): no icon handoff either, the bar draws the package's ./icon.png
createAirshipApp(entry)
