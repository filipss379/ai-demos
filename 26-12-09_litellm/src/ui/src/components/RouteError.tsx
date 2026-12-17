import { useEffect } from "react";
import { useRouteError, isRouteErrorResponse } from "react-router-dom";
import { toast } from "sonner";
import { AlertCircle } from "lucide-react";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

function getMessage(error: unknown): string {
  if (isRouteErrorResponse(error)) {
    return error.statusText || `Request failed with status ${error.status}`;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "Unexpected error. Please try again.";
}

export function RouteError() {
  const error = useRouteError();
  const message = getMessage(error);

  useEffect(() => {
    toast.error(message);
  }, [message]);

  return (
    <Alert variant="destructive">
      <AlertCircle />
      <AlertTitle>Something went wrong</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
      <div className="col-start-2 mt-3 flex flex-wrap gap-3">
        <Button size="sm" onClick={() => window.location.reload()}>
          Reload
        </Button>
        <Button size="sm" variant="outline" onClick={() => history.back()}>
          Go back
        </Button>
      </div>
    </Alert>
  );
}
