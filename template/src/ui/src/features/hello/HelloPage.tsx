import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Send } from "lucide-react";
import { toast } from "sonner";
import { useAppDispatch, useAppSelector } from "@/hooks";
import { DEMO_IDENTITY } from "@/config/identity";
import { handleApiError } from "@/lib/api-errors";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { addGreeting, fetchGreetings } from "./greetingsSlice";

export function HelloPage() {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const { items, loading, saving, error } = useAppSelector((state) => state.greetings);
  const [message, setMessage] = useState("");

  useEffect(() => {
    // Errors are stored in the slice (rejected case) and rendered below.
    void dispatch(fetchGreetings());
  }, [dispatch]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = message.trim();
    if (!trimmed) return;
    try {
      await dispatch(addGreeting(trimmed)).unwrap();
      setMessage("");
      toast.success(t("hello.saved"));
    } catch (err) {
      handleApiError(err, t("hello.saveFailed"));
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("hello.title")}</h1>
        <p className="text-muted-foreground">{t("hello.subtitle")}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Badge variant="outline">
            {t("hello.user")}: {DEMO_IDENTITY.userId}
          </Badge>
          <Badge variant="outline">
            {t("hello.tenant")}: {DEMO_IDENTITY.tenantId}
          </Badge>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("hello.newGreeting")}</CardTitle>
          <CardDescription>{t("hello.newGreetingDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(event) => void handleSubmit(event)} className="flex items-end gap-2">
            <div className="flex flex-1 flex-col gap-2">
              <Label htmlFor="message">{t("hello.message")}</Label>
              <Input
                id="message"
                value={message}
                placeholder={t("hello.placeholder")}
                onChange={(event) => setMessage(event.target.value)}
              />
            </div>
            <Button type="submit" disabled={saving || !message.trim()}>
              <Send />
              {t("hello.send")}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("hello.listTitle")}</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center py-6">
              <Spinner />
            </div>
          ) : error ? (
            <p className="text-sm text-destructive">{error}</p>
          ) : items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("hello.empty")}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("hello.message")}</TableHead>
                  <TableHead>{t("hello.createdAt")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((greeting) => (
                  <TableRow key={greeting.id}>
                    <TableCell>{greeting.message}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {new Date(greeting.createdAt).toLocaleString("en")}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
