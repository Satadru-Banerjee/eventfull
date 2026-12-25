import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import Analytics from './Analytics.jsx'
import Gate from './Auth.jsx'
import './styles.css'
import './extra.css'
const admin = location.pathname.startsWith('/analytics')
createRoot(document.getElementById('root')).render(<Gate title={admin ? 'EventFull Analytics' : 'EventFull'}>{s => admin ? <Analytics session={s} /> : <App session={s} />}</Gate>)
