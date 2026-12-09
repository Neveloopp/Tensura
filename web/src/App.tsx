import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider, RequireAuth, RequireOwner } from './lib/auth'
import Shell from './components/Shell'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Bots from './pages/Bots'
import PairPage from './pages/Pair'
import BotSettingsPage from './pages/BotSettings'
import Groups from './pages/Groups'
import Stickers from './pages/Stickers'
import AccountPage from './pages/Account'
import Admin from './pages/Admin'
import NotFound from './pages/NotFound'

export default function App() {
  return (
    <BrowserRouter basename="/panel">
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<RequireAuth><Shell /></RequireAuth>}>
            <Route index element={<Dashboard />} />
            <Route path="bots" element={<Bots />} />
            <Route path="bots/pair" element={<PairPage />} />
            <Route path="bots/:botId" element={<BotSettingsPage />} />
            <Route path="main" element={<RequireOwner><BotSettingsPage mainOnly /></RequireOwner>} />
            <Route path="groups" element={<Groups />} />
            <Route path="stickers" element={<Stickers />} />
            <Route path="account" element={<AccountPage />} />
            <Route path="admin" element={<RequireOwner><Admin /></RequireOwner>} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  )
}
