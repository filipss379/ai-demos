export type Greeting = {
  id: string;
  tenantId: string;
  userId: string;
  message: string;
  createdAt: string;
};

export type WhoAmI = {
  userId: string;
  tenantId: string;
};
