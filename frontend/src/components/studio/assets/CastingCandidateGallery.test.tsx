import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { CastingCandidateGallery, type CastingCandidate } from "./CastingCandidateGallery";

const candidates: CastingCandidate[] = [
  { id: "A", characterId: "role-001", imageUrl: "https://example.test/a.png", errorMessage: null, status: "completed" },
  { id: "B", characterId: "role-001", imageUrl: null, errorMessage: null, status: "generating" },
  { id: "C", characterId: "role-001", imageUrl: null, errorMessage: "上游渲染超时", status: "failed" },
  { id: "D", characterId: "role-001", imageUrl: null, errorMessage: null, status: "queued" },
];

it("A 完成、B 生成中、C 失败：预览 A、重试 C 各一次，B 无动作", async () => {
  const user = userEvent.setup();
  const onPreview = vi.fn();
  const onRetry = vi.fn();
  render(<CastingCandidateGallery candidates={candidates} selectedCandidateId={null} onPreview={onPreview} onRetry={onRetry} />);

  expect(screen.getAllByRole("listitem")).toHaveLength(4);
  expect(screen.getByRole("img", { name: "候选 A 定妆照" })).toHaveAttribute("src", "https://example.test/a.png");
  expect(screen.getByText("上游渲染超时")).toBeVisible();
  expect(screen.getAllByText("生成中").length).toBeGreaterThan(0);
  expect(screen.getAllByText("排队中").length).toBeGreaterThan(0);

  await user.click(screen.getByRole("button", { name: "预览候选 A" }));
  await user.click(screen.getByRole("button", { name: "重试候选 C" }));
  expect(onPreview).toHaveBeenCalledTimes(1);
  expect(onPreview).toHaveBeenCalledWith("A");
  expect(onRetry).toHaveBeenCalledTimes(1);
  expect(onRetry).toHaveBeenCalledWith("C");

  const generating = screen.getByRole("button", { name: "预览候选 B" });
  expect(generating).toBeDisabled();
  await user.click(generating);
  const queued = screen.getByRole("button", { name: "预览候选 D" });
  expect(queued).toBeDisabled();
  await user.click(queued);
  expect(onPreview).toHaveBeenCalledTimes(1);
  expect(onRetry).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "重试候选 B" })).not.toBeInTheDocument();
});

it("重新排序后高亮仍跟随选中的候选 ID", () => {
  const reordered = [candidates[2], candidates[1], candidates[0], candidates[3]].map((item) => ({ ...item }));
  const { rerender } = render(
    <CastingCandidateGallery candidates={candidates} selectedCandidateId="A" onPreview={vi.fn()} onRetry={vi.fn()} />,
  );
  expect(screen.getByText("A").closest("li")).toHaveAttribute("aria-current", "true");
  rerender(<CastingCandidateGallery candidates={reordered} selectedCandidateId="A" onPreview={vi.fn()} onRetry={vi.fn()} />);
  const items = screen.getAllByRole("listitem");
  expect(items.map((item) => item.getAttribute("data-candidate-id"))).toEqual(["C", "B", "A", "D"]);
  const selected = items.filter((item) => item.getAttribute("aria-current") === "true");
  expect(selected).toHaveLength(1);
  expect(selected[0]).toHaveAttribute("data-candidate-id", "A");
  expect(screen.getByRole("button", { name: "预览候选 A" })).toHaveAttribute("aria-pressed", "true");
});

it("选中状态完全由父组件控制", () => {
  const { rerender } = render(
    <CastingCandidateGallery candidates={candidates} selectedCandidateId={null} onPreview={vi.fn()} onRetry={vi.fn()} />,
  );
  expect(screen.getAllByRole("listitem").every((item) => !item.hasAttribute("aria-current"))).toBe(true);
  rerender(<CastingCandidateGallery candidates={candidates} selectedCandidateId="B" onPreview={vi.fn()} onRetry={vi.fn()} />);
  expect(screen.getByText("B").closest("li")).toHaveAttribute("aria-current", "true");
  expect(screen.getByText("A").closest("li")).not.toHaveAttribute("aria-current");
});

it("空候选数组显示空态且没有可操作按钮", () => {
  const onPreview = vi.fn();
  const onRetry = vi.fn();
  render(<CastingCandidateGallery candidates={[]} selectedCandidateId={null} onPreview={onPreview} onRetry={onRetry} />);
  expect(screen.getByRole("status")).toHaveTextContent("暂无候选");
  expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  expect(onPreview).not.toHaveBeenCalled();
  expect(onRetry).not.toHaveBeenCalled();
});

it("完成但图片地址为空时禁用预览且不触发回调", async () => {
  const user = userEvent.setup();
  const onPreview = vi.fn();
  const onRetry = vi.fn();
  const blank: CastingCandidate[] = [
    { id: "E", characterId: "role-001", imageUrl: null, errorMessage: null, status: "completed" },
    { id: "F", characterId: "role-001", imageUrl: "", errorMessage: null, status: "completed" },
  ];
  render(<CastingCandidateGallery candidates={blank} selectedCandidateId={null} onPreview={onPreview} onRetry={onRetry} />);
  for (const id of ["E", "F"]) {
    const preview = screen.getByRole("button", { name: `预览候选 ${id}` });
    expect(preview).toBeDisabled();
    expect(preview).toHaveAttribute("title", "暂无预览图");
    await user.click(preview);
  }
  expect(screen.getAllByText("暂无预览图")).toHaveLength(2);
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(onPreview).not.toHaveBeenCalled();
  expect(onRetry).not.toHaveBeenCalled();
});

it("失败项独立重试，缺少错误信息时显示兜底原因", async () => {
  const user = userEvent.setup();
  const onPreview = vi.fn();
  const onRetry = vi.fn();
  const failed: CastingCandidate[] = [
    { id: "G", characterId: "role-001", imageUrl: null, errorMessage: null, status: "failed" },
    { id: "H", characterId: "role-001", imageUrl: null, errorMessage: "角色名冲突", status: "failed" },
    { id: "I", characterId: "role-001", imageUrl: "https://example.test/i.png", errorMessage: null, status: "completed" },
  ];
  render(<CastingCandidateGallery candidates={failed} selectedCandidateId="H" onPreview={onPreview} onRetry={onRetry} />);
  expect(screen.getByText("生成失败，请重试")).toBeVisible();
  expect(screen.getByText("角色名冲突")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "重试候选 G" }));
  expect(onRetry).toHaveBeenCalledTimes(1);
  expect(onRetry).toHaveBeenLastCalledWith("G");
  await user.click(screen.getByRole("button", { name: "重试候选 H" }));
  expect(onRetry).toHaveBeenCalledTimes(2);
  expect(onRetry).toHaveBeenLastCalledWith("H");
  expect(onPreview).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "预览候选 I" })).toBeEnabled();
});

it("显式按钮支持键盘 Enter 与空格，触发与鼠标一致", async () => {
  const user = userEvent.setup();
  const onPreview = vi.fn();
  const onRetry = vi.fn();
  render(<CastingCandidateGallery candidates={candidates} selectedCandidateId="A" onPreview={onPreview} onRetry={onRetry} />);

  const preview = screen.getByRole("button", { name: "预览候选 A" });
  preview.focus();
  expect(preview).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(onPreview).toHaveBeenLastCalledWith("A");
  await user.keyboard(" ");
  expect(onPreview).toHaveBeenCalledTimes(2);

  const retry = screen.getByRole("button", { name: "重试候选 C" });
  retry.focus();
  expect(retry).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(onRetry).toHaveBeenLastCalledWith("C");
  await user.keyboard(" ");
  expect(onRetry).toHaveBeenCalledTimes(2);
});
