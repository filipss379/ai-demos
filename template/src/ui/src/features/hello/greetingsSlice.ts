import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { createGreeting, getGreetings } from "@/api/greetings";
import type { Greeting } from "@/types/greeting";

interface GreetingsState {
  items: Greeting[];
  loading: boolean;
  saving: boolean;
  error: string | null;
}

const initialState: GreetingsState = {
  items: [],
  loading: false,
  saving: false,
  error: null,
};

export const fetchGreetings = createAsyncThunk("greetings/fetchAll", () => getGreetings());

export const addGreeting = createAsyncThunk("greetings/add", (message: string) =>
  createGreeting(message),
);

const greetingsSlice = createSlice({
  name: "greetings",
  initialState,
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(fetchGreetings.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(fetchGreetings.fulfilled, (state, action) => {
        state.items = action.payload;
        state.loading = false;
      })
      .addCase(fetchGreetings.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message ?? "Failed to fetch greetings";
      });

    builder
      .addCase(addGreeting.pending, (state) => {
        state.saving = true;
      })
      .addCase(addGreeting.fulfilled, (state, action) => {
        state.items.unshift(action.payload);
        state.saving = false;
      })
      .addCase(addGreeting.rejected, (state) => {
        state.saving = false;
      });
  },
});

export default greetingsSlice.reducer;
