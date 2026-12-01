import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";
import { ReviewerSignIn } from "../components/approvals/reviewer-sign-in";
import { api } from "../lib/api/forge";
afterEach(() => vi.restoreAllMocks());
function show() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ReviewerSignIn org="workspace" />
    </QueryClientProvider>,
  );
}
test("uses password sign-in and shows sign-out without a token field", async () => {
  const session = vi
    .spyOn(api, "reviewerSession")
    .mockResolvedValue({ configured: true, signed_in: false, username: null });
  const login = vi.spyOn(api, "signInReviewer").mockImplementation(async () => {
    session.mockResolvedValue({
      configured: true,
      signed_in: true,
      username: "reviewer",
    });
    return {};
  });
  const logout = vi
    .spyOn(api, "signOutReviewer")
    .mockImplementation(async () => {
      session.mockResolvedValue({
        configured: true,
        signed_in: false,
        username: null,
      });
      return {};
    });
  show();
  fireEvent.change(await screen.findByLabelText("Reviewer password"), {
    target: { value: "private-test-password" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign in as reviewer" }));
  await waitFor(() =>
    expect(login).toHaveBeenCalledWith(
      "workspace",
      "reviewer",
      "private-test-password",
    ),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
  await waitFor(() => expect(logout).toHaveBeenCalledWith("workspace"));
  expect(await screen.findByLabelText("Reviewer password")).toHaveValue("");
  expect(
    screen.queryByLabelText("Local reviewer credential"),
  ).not.toBeInTheDocument();
});
test("shows a one-time private setup instruction when unconfigured", async () => {
  vi.spyOn(api, "reviewerSession").mockResolvedValue({
    configured: false,
    signed_in: false,
    username: null,
  });
  show();
  expect(await screen.findByText("./reviewer-account")).toBeVisible();
});

test("reveals and hides the typed password without submitting the form", async () => {
  vi.spyOn(api, "reviewerSession").mockResolvedValue({
    configured: true,
    signed_in: false,
    username: null,
  });
  const login = vi.spyOn(api, "signInReviewer");
  show();
  const password = await screen.findByLabelText("Reviewer password");
  fireEvent.change(password, { target: { value: "disposable-password" } });
  expect(password).toHaveAttribute("type", "password");
  fireEvent.click(screen.getByRole("button", { name: "Show password" }));
  expect(password).toHaveAttribute("type", "text");
  expect(password).toHaveValue("disposable-password");
  fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
  expect(password).toHaveAttribute("type", "password");
  expect(login).not.toHaveBeenCalled();
});
