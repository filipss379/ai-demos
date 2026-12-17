import { API_CONFIG } from "@/config/api";
import { DEMO_IDENTITY, IDENTITY_HEADERS } from "@/config/identity";

type Identity = {
  userId: string;
  tenantId: string;
};

type ApiClientOptions = {
  getIdentity?: () => Identity;
  timeoutMs?: number;
  retries?: number;
};

type RequestOptions = RequestInit & {
  correlationId?: string;
  timeoutMs?: number;
  retries?: number;
};

const RETRYABLE_STATUS = new Set([500, 502, 503, 504]);

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function getErrorPayload(text: string, contentType: string): { message?: string; details?: unknown } {
  const trimmedText = text.trim();
  if (!trimmedText) {
    return {};
  }

  const parsed = contentType.includes("application/json") ? parseJson(trimmedText) : null;

  if (typeof parsed === "string") {
    return { message: parsed, details: parsed };
  }

  if (parsed && typeof parsed === "object" && "message" in parsed) {
    const message = (parsed as { message?: unknown }).message;
    return {
      message: typeof message === "string" ? message : trimmedText,
      details: parsed,
    };
  }

  return {
    message: trimmedText,
    details: parsed ?? trimmedText,
  };
}

export class ApiError extends Error {
  status: number;
  details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

export class ApiClient {
  private baseURL: string;
  private getIdentity: () => Identity;
  private timeoutMs: number;
  private retries: number;

  constructor(baseURL: string, options: ApiClientOptions = {}) {
    this.baseURL = baseURL;
    this.getIdentity = options.getIdentity ?? (() => DEMO_IDENTITY);
    this.timeoutMs = options.timeoutMs ?? 10000;
    this.retries = options.retries ?? 1;
  }

  private async request<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
    const url = `${this.baseURL}${endpoint}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? this.timeoutMs);

    const identity = this.getIdentity();
    const headers = new Headers(options.headers ?? {});
    headers.set("Content-Type", "application/json");
    headers.set("X-Correlation-ID", options.correlationId ?? crypto.randomUUID());
    headers.set(IDENTITY_HEADERS.userId, identity.userId);
    headers.set(IDENTITY_HEADERS.tenantId, identity.tenantId);

    const config: RequestInit = {
      ...options,
      headers,
      signal: controller.signal,
    };

    const maxRetries = options.retries ?? this.retries;
    let attempt = 0;
    let lastError: unknown;

    while (attempt <= maxRetries) {
      try {
        const response = await fetch(url, config);

        if (!response.ok) {
          if (RETRYABLE_STATUS.has(response.status) && attempt < maxRetries) {
            attempt += 1;
            await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
            continue;
          }

          const errorText = await response.text().catch(() => "");
          const errorData = getErrorPayload(errorText, response.headers.get("Content-Type") || "");
          throw new ApiError(
            errorData.message || `HTTP ${response.status}: ${response.statusText}`,
            response.status,
            errorData.details,
          );
        }

        if (response.status === 204) {
          return undefined as T;
        }

        const contentType = response.headers.get("Content-Type") || "";
        if (contentType.includes("application/json")) {
          return (await response.json()) as T;
        }

        return (await response.text()) as unknown as T;
      } catch (error) {
        lastError = error;

        if (error instanceof ApiError) {
          throw error;
        }

        if ((error as Error)?.name === "AbortError") {
          throw new ApiError("Request timed out", 0, error);
        }

        if (attempt < maxRetries) {
          attempt += 1;
          await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
          continue;
        }

        throw new ApiError("Network error. Please check your connection.", 0, error);
      } finally {
        clearTimeout(timeout);
      }
    }

    throw lastError instanceof Error ? lastError : new ApiError("Unexpected error", 0, lastError);
  }

  async get<T>(endpoint: string, options?: RequestOptions): Promise<T> {
    return this.request<T>(endpoint, { ...options, method: "GET" });
  }

  async post<T>(endpoint: string, data?: unknown, options?: RequestOptions): Promise<T> {
    return this.request<T>(endpoint, {
      ...options,
      method: "POST",
      body: data ? JSON.stringify(data) : undefined,
    });
  }

  async put<T>(endpoint: string, data?: unknown, options?: RequestOptions): Promise<T> {
    return this.request<T>(endpoint, {
      ...options,
      method: "PUT",
      body: data ? JSON.stringify(data) : undefined,
    });
  }

  async delete<T>(endpoint: string, options?: RequestOptions): Promise<T> {
    return this.request<T>(endpoint, { ...options, method: "DELETE" });
  }
}

export const apiClient = new ApiClient(API_CONFIG.baseURL, {
  timeoutMs: API_CONFIG.timeout,
  retries: 2,
});
