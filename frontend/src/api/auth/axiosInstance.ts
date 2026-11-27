import axios from "axios";

export const axiosInstance = axios.create({
  baseURL: import.meta.env.VITE_API_URL,
  withCredentials: true,
  headers: { "Content-Type": "application/json" },
});
console.log("Axios baseURL:", axiosInstance.defaults.baseURL);
console.log("Raw VITE_API_URL:", import.meta.env.VITE_API_URL);

const AUTH_PATHS = [
  "/api/auth/signin",
  "/api/auth/signup",
  "/api/auth/2fa",
  "/api/auth/email",
  "/api/auth/gdpr",
  "/api/auth/session",
  "/api/auth/signout",
];

axiosInstance.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    const url: string = error?.config.url ?? "";
    const isAuthPath = AUTH_PATHS.some((p) => url.includes(p));

    if (status == 401 && !isAuthPath) {
      window.dispatchEvent(new Event("auth:unauthorized"));
    }
    return Promise.reject(error);
  },
);

// export const axiosInstance = axios.create({
//     baseURL: import.meta.env.VITE_API_URL || '',
//     withCredentials: true,
//     headers: { 'Content-Type': 'application/json' },
// });

// // The nginx gateway answers 401 for a protected route when the session cookie
// // is no longer accepted (expired or revoked). Surface that as a single window
// // event so AuthProvider can clear state and bounce to sign-in, regardless of
// // which page fired the request. The auth endpoints are excluded: a 401 there
// // means "wrong credentials"/"bad token", not "your session just died", and the
// // sign-in / verify pages handle those themselves.
// const AUTH_PATHS = [
//   '/api/auth/signin',
//   '/api/auth/signup',
//   '/api/auth/2fa',
//   '/api/auth/email/',
//   '/api/auth/gdpr/',
//   '/api/auth/session',
//   '/api/auth/signout',
// ];

// axiosInstance.interceptors.response.use(
//   (response) => response,
//   (error) => {
//     const status = error?.response?.status;
//     const url: string = error?.config?.url ?? '';
//     const isAuthPath = AUTH_PATHS.some((p) => url.includes(p));

//     if (status === 401 && !isAuthPath) {
//       window.dispatchEvent(new Event('auth:unauthorized'));
//     }
//     return Promise.reject(error);
//   },
// );
