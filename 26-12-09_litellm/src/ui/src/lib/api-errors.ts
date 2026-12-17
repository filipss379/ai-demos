import { toast } from 'sonner';
import { ApiError } from './api-client';

export function handleApiError(error: unknown, context?: string): void {
  console.error('API Error:', error);

  let message = 'An unexpected error occurred';

  if (error instanceof ApiError) {
    message = error.message;
    
    // Customize messages based on status code
    switch (error.status) {
      case 0:
        message = 'Network error. Please check your connection.';
        break;
      case 400:
        message = `Invalid request: ${error.message}`;
        break;
      case 401:
        message = 'Unauthorized. Please log in.';
        break;
      case 403:
        message = 'Access denied.';
        break;
      case 404:
        message = 'Resource not found.';
        break;
      case 500:
        message = 'Server error. Please try again later.';
        break;
    }
  } else if (error instanceof Error) {
    message = error.message;
  }

  if (context) {
    message = `${context}: ${message}`;
  }

  toast.error(message);
}
