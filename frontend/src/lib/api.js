import axios from "axios";
import * as swr from "@/lib/swr";
import { redirectToLogin } from "@/lib/navigation";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL || "";
export const API = `${BACKEND_URL}/api`;

export const api = axios.create({ baseURL: API });

api.interceptors.request.use((cfg) => {
  const token = localStorage.getItem("outreachos_token");
  if (token) cfg.headers.Authorization = `Bearer ${token}`;
  return cfg;
});

api.interceptors.response.use(
  (r) => r,
  (err) => {
    if (err?.response?.status === 401) {
      localStorage.removeItem("outreachos_token");
      localStorage.removeItem("outreachos_session");
      swr.clear();
      if (!window.location.pathname.startsWith("/login") && !window.location.pathname.startsWith("/register")) {
        redirectToLogin();
      }
    }
    return Promise.reject(err);
  }
);
