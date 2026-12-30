import { readLocalStorageValue } from "@mantine/hooks";
import axios, { AxiosError } from "axios";

const service = axios.create({
  baseURL: "",
  timeout: 1 * 60 * 60 * 1000,
});

service.interceptors.request.use((config) => {
  // The address is unknown while the wallet is locked and for a moment after.
  // Sent without it, a request gets the app's own index.html as its answer.
  if (!config.url?.startsWith("http")) {
    const reason = "The address of the local API is not known yet";
    throw new AxiosError(reason, AxiosError.ERR_NETWORK, config);
  }
  const token = readLocalStorageValue({ key: "token", defaultValue: "" });
  if (token) {
    config.headers["authorization"] = `${token}`;
  }
  return config;
});

service.interceptors.response.use(
  (response) => {
    if (response.status === 200 && response.data.code === 10012) {
      localStorage.setItem("token", "");
    }
    return response;
  },
  (error) => {
    return Promise.reject(error);
  }
);

export const url = (url: string) => {
  return url;
};

export default service;
