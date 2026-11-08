import React, { createContext, useContext, useState, useEffect } from 'react';
import apiClient from '../api/client';

export interface UserProfile {
  id: string;
  email: string;
  full_name: string;
  phone?: string | null;
  is_platform_admin: boolean;
  tenant_id: string | null;
  tenant: {
    id: string;
    name: string;
    slug: string;
    plan: string;
  } | null;
  role: string;
  mfa_enabled?: boolean;
}

interface AuthContextType {
  user: UserProfile | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<{ mfaRequired?: boolean; challengeToken?: string }>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchProfile = async () => {
    try {
      const res = await apiClient.get('/auth/me');
      if (res.data?.data) {
        const u = res.data.data;
        setUser(u);
        localStorage.setItem('user', JSON.stringify({
          id: u.id,
          email: u.email,
          name: u.full_name,
          full_name: u.full_name,
          phone: u.phone,
          role: u.role,
          is_platform_admin: u.is_platform_admin,
        }));
        if (u.tenant) {
          localStorage.setItem('tenant', JSON.stringify(u.tenant));
        }
      } else {
        setUser(null);
      }
    } catch (e) {
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchProfile();
  }, []);

  const login = async (email: string, password: string) => {
    const res = await apiClient.post('/auth/login', { email, password });
    const data = res.data?.data;

    if (data?.mfa_required) {
      return {
        mfaRequired: true,
        challengeToken: data.mfa_challenge_token,
      };
    }

    if (data?.access_token) {
      sessionStorage.setItem('access_token', data.access_token);
      localStorage.setItem('access_token', data.access_token);
    }

    if (data?.user) {
      localStorage.setItem('user', JSON.stringify({
        id: data.user.id,
        email: data.user.email,
        name: data.user.full_name,
        full_name: data.user.full_name,
        phone: data.user.phone,
        role: data.user.role,
        is_platform_admin: data.user.is_platform_admin,
      }));
      if (data.user.tenant) {
        localStorage.setItem('tenant', JSON.stringify(data.user.tenant));
      }
    }

    await fetchProfile();
    return {};
  };

  const logout = async () => {
    try {
      await apiClient.post('/auth/logout');
    } catch (e) {
      // ignore
    } finally {
      sessionStorage.removeItem('access_token');
      localStorage.removeItem('access_token');
      localStorage.removeItem('user');
      localStorage.removeItem('tenant');
      setUser(null);
      window.location.href = '/login';
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, refreshProfile: fetchProfile }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

