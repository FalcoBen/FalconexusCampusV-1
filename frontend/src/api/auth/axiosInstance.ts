import axios from 'axios';

export const axiosInstance = axios.create({
    baseURL: import.meta.env.VITE_API_URL || 'localhost:3333',
    withCredentials: true,
    headers: { 'Content-Type': 'application/json' },
});