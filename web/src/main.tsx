import '@fontsource-variable/figtree'
import { Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import 'react-day-picker/style.css'
import './style.css'
import { applyTheme } from './ui/Settings'

applyTheme()
class Catch extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) { return { error } }
  render() {
    return this.state.error ? <div className="wait"><h1>This page stopped working</h1><p>Your notes are safe. Reload to carry on. If it happens again, tell Claude or ChatGPT this: {this.state.error.message}</p><button className="btn" onClick={() => location.reload()}>Reload</button></div> : this.props.children
  }
}
createRoot(document.getElementById('root')!).render(<Catch><App /></Catch>)
