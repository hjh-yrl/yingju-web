import React, { Suspense } from 'react';
import { Navigate, Route, BrowserRouter as Router, Routes } from 'react-router-dom';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
import IntersectObserver from '@/components/common/IntersectObserver';
import { Toaster } from '@/components/ui/sonner';
import { AppProvider } from '@/contexts/AppContext';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { RouteLoading, routes } from './routes';

const App: React.FC = () => {
  return (
    <ThemeProvider>
    <AppProvider>
      <Router>
        <IntersectObserver />
        <ErrorBoundary>
          {/* [v73i] 路由级代码分割：页面按需加载，加载期间显示占位 */}
          <Suspense fallback={<RouteLoading />}>
            <Routes>
              {routes.map((route, index) => (
                <Route key={index} path={route.path} element={route.element} />
              ))}
              {/* 未定义路径统一重定向到根路由 */}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
        <Toaster />
      </Router>
    </AppProvider>
    </ThemeProvider>
  );
};

export default App;
