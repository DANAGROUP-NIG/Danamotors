import { useQuery } from "@tanstack/react-query";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { apiPost } from "@/lib/api/apiClient";
import { API_ROUTES } from "@/lib/constants/apiRoutes";

export type BookingCustomerMatch = {
  id: string;
  customerId: string;
  firstName: string;
  lastName: string;
};

export type BookingContact = {
  firstName: string;
  lastName: string;
  email: string | null;
  phoneNumber: string | null;
  vehicles: BookingVehicle[];
};

export type BookingVehicle = {
  registrationNumber: string;
  make: string | null;
  model: string | null;
  year: number | null;
  vin: string;
};

export function useBookingCustomerSearch(
  email: string,
  input: string,
  open: boolean,
) {
  const code = input.trim().toUpperCase();
  const debounced = useDebouncedValue(code, 350);
  const debouncedEmail = useDebouncedValue(email, 350);
  const valid = /^[A-Z0-9][A-Z0-9._/-]{2,49}$/.test(code);
  const hasEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const ready =
    hasEmail && open && valid && code === debounced && email === debouncedEmail;
  const query = useQuery({
    queryKey: ["booking-customer-search", email, open && valid ? code : ""],
    queryFn: ({ signal }) =>
      apiPost<BookingCustomerMatch[]>(
        API_ROUTES.bookingCustomer.search,
        { customerId: code, email },
        { signal },
      ),
    enabled: ready,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  return {
    matches: ready ? (query.data ?? []) : [],
    hasEmail,
    loading: hasEmail && open && valid && (!ready || query.isFetching),
    error: ready && query.isError,
    checked: ready && query.isSuccess,
  };
}

export function getBookingContact(
  result: BookingCustomerMatch,
  email: string,
  signal: AbortSignal,
) {
  return apiPost<BookingContact | null>(
    API_ROUTES.bookingCustomer.detail(result.id),
    {
      customerId: result.customerId,
      email,
    },
    { signal },
  );
}
