import { lazy, Suspense } from 'react'
import { createBrowserRouter, Outlet, RouterProvider, useLocation } from 'react-router'
import { AuthProvider } from './context/AuthContext'
import Home from './pages/Home'
import Play from './pages/Play'
import ErrorBoundary from './components/ErrorBoundary'
import Embers from './components/Embers'

const Watch = lazy(() => import('./pages/Watch'))
const Login = lazy(() => import('./pages/admin/Login'))
const AdminLayout = lazy(() => import('./pages/admin/AdminLayout'))
const Dashboard = lazy(() => import('./pages/admin/Dashboard'))
const QuizList = lazy(() => import('./pages/admin/QuizList'))
const QuizEditor = lazy(() => import('./pages/admin/QuizEditor'))
const CardLibrary = lazy(() => import('./pages/admin/CardLibrary'))
const ClassLibrary = lazy(() => import('./pages/admin/ClassLibrary'))
const MatchHistory = lazy(() => import('./pages/admin/MatchHistory'))
const HostGame = lazy(() => import('./pages/admin/HostGame'))

// Embers drift behind the player-facing and host-game screens only.
function Ambient() {
  const { pathname } = useLocation()
  const game = !pathname.startsWith('/admin') || pathname.endsWith('/host')
  return game ? <Embers /> : null
}

function RouteFallback() {
  return <div className="game-page center-page"><p className="blink">LOADING…</p></div>
}

function RootLayout() {
  return (
    <>
      <Ambient />
      <ErrorBoundary>
        <Suspense fallback={<RouteFallback />}>
          <Outlet />
        </Suspense>
      </ErrorBoundary>
    </>
  )
}

const router = createBrowserRouter([
  {
    element: <RootLayout />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/play/:code', element: <Play /> },
      { path: '/watch/:code', element: <Watch /> },
      { path: '/admin/login', element: <Login /> },
      {
        path: '/admin',
        element: <AdminLayout />,
        children: [
          { index: true, element: <Dashboard /> },
          { path: 'quizzes', element: <QuizList /> },
          { path: 'quizzes/new', element: <QuizEditor key="new" /> },
          { path: 'quizzes/:id/edit', element: <QuizEditor key="edit" /> },
          { path: 'cards', element: <CardLibrary /> },
          { path: 'classes', element: <ClassLibrary /> },
          { path: 'history', element: <MatchHistory /> },
          { path: 'quizzes/:id/host', element: <HostGame /> },
        ],
      },
      { path: '*', element: <Home /> },
    ],
  },
])

export default function App() {
  return (
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  )
}
