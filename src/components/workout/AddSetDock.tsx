import { Plus, Repeat } from "lucide-react";
import { BackfillBlockHint, type BackfillBlockHintProps } from "@/components/workout/BackfillBlockHint";
import { DockActionButtons, type DockActionButtonsProps } from "@/components/workout/DockActionButtons";
import { DockExercisePicker, type DockExercisePickerProps } from "@/components/workout/DockExercisePicker";
import { LastSessionFillBar, type LastSessionFillBarProps } from "@/components/workout/LastSessionFillBar";
import { PlateCalculator, type PlateCalculatorProps } from "@/components/workout/PlateCalculator";
import { SetInputFields, type SetInputFieldsProps } from "@/components/workout/SetInputFields";
import { SetTypeToggle, type SetTypeToggleProps } from "@/components/workout/SetTypeToggle";
import { SubFieldsEditor, type SubFieldsEditorProps } from "@/components/workout/SubFieldsEditor";

// 額外組數新增面板 (如加碼動作或臨時加組)。輸入 state 留在 page：載入草稿、切換與替換動作都會改到它
export interface AddSetDockProps
  extends BackfillBlockHintProps,
    DockActionButtonsProps,
    DockExercisePickerProps,
    LastSessionFillBarProps,
    PlateCalculatorProps,
    SetInputFieldsProps,
    SetTypeToggleProps,
    SubFieldsEditorProps {}

export function AddSetDock({
  session,
  dockMuscleFilter,
  setDockMuscleFilter,
  dockExerciseSearch,
  setDockExerciseSearch,
  displayExercises,
  selectedExId,
  handleSelectExercise,
  setNewExMuscle,
  setNewExName,
  setShowNewExerciseModal,
  setsByExercise,
  dockAppendMode,
  setDockAppendMode,
  ghostMap,
  ghostSessionMap,
  isSetCompleted,
  inputType,
  setInputType,
  inputWeight,
  setInputWeight,
  inputReps,
  setInputReps,
  inputNotes,
  setInputNotes,
  inputSubFields,
  setInputSubFields,
  showPlateCalc,
  setShowPlateCalc,
  barWeight,
  setBarWeight,
  sets,
  handleAddSet,
  handleRepeatLastSet,
}: AddSetDockProps) {
  return (
    <div className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-3.5 sm:p-4 space-y-3 shadow-lg">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h4 className="text-xs font-black text-gray-300 uppercase tracking-wider flex items-center gap-1.5 min-w-0">
          <Plus className="w-4 h-4 text-emerald-400 stroke-[3] shrink-0" />
          <span>新增組數 (加碼或臨時加組)</span>
        </h4>

        <button
          type="button"
          onClick={handleRepeatLastSet}
          disabled={!selectedExId || sets.filter((s) => s.exercise_id === selectedExId).length === 0}
          className="text-xs bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] text-emerald-400 font-bold px-3 h-10 rounded-xl flex items-center gap-1 active:scale-95 shrink-0 whitespace-nowrap disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
          title="重複上一組"
        >
          <Repeat className="w-3 h-3 shrink-0" />
          <span>重複上一組</span>
        </button>
      </div>

      {/* 部位篩選標籤 + 搜尋 */}
      <DockExercisePicker
        session={session}
        dockMuscleFilter={dockMuscleFilter}
        setDockMuscleFilter={setDockMuscleFilter}
        dockExerciseSearch={dockExerciseSearch}
        setDockExerciseSearch={setDockExerciseSearch}
        displayExercises={displayExercises}
        selectedExId={selectedExId}
        handleSelectExercise={handleSelectExercise}
        setNewExMuscle={setNewExMuscle}
        setNewExName={setNewExName}
        setShowNewExerciseModal={setShowNewExerciseModal}
      />

      {/* 組別模式切換：正式組、熱身組、遞減組 */}
      <SetTypeToggle
        inputType={inputType}
        setInputType={setInputType}
      />

      {/* 上次同順位實測一鍵帶入快捷條 (區分熱身組與正式組，嚴格比對相同動作順位) */}
      <LastSessionFillBar
        selectedExId={selectedExId}
        setsByExercise={setsByExercise}
        dockAppendMode={dockAppendMode}
        ghostMap={ghostMap}
        ghostSessionMap={ghostSessionMap}
        inputType={inputType}
        setInputType={setInputType}
        setInputWeight={setInputWeight}
        setInputReps={setInputReps}
        isSetCompleted={isSetCompleted}
        session={session}
      />

      {/* 主輸入框：重量 (Kg) 與 次數 (下) — 極簡乾淨不擠壓 */}
      <SetInputFields
        inputWeight={inputWeight}
        setInputWeight={setInputWeight}
        inputReps={inputReps}
        setInputReps={setInputReps}
        inputNotes={inputNotes}
        setInputNotes={setInputNotes}
      />

      {/* 奧運槓槓片速算切換 */}
      <PlateCalculator
        showPlateCalc={showPlateCalc}
        setShowPlateCalc={setShowPlateCalc}
        barWeight={barWeight}
        setBarWeight={setBarWeight}
        inputWeight={inputWeight}
      />

      {/* ⭐ 支援在同一組內增加多個欄位 (休 / 補 / 遞減) */}
      <SubFieldsEditor
        inputWeight={inputWeight}
        inputSubFields={inputSubFields}
        setInputSubFields={setInputSubFields}
      />

      {/* 若所選動作在前面段落已做過（中間隔了其他動作），清楚提示將新增在最後並提供一鍵切換 */}
      <BackfillBlockHint
        selectedExId={selectedExId}
        setsByExercise={setsByExercise}
        dockAppendMode={dockAppendMode}
        setDockAppendMode={setDockAppendMode}
        handleSelectExercise={handleSelectExercise}
      />

      {/* 雙核心做組動作按鈕：新增此組 ＋ 快速複製上一組 */}
      <DockActionButtons
        handleAddSet={handleAddSet}
        inputReps={inputReps}
        handleRepeatLastSet={handleRepeatLastSet}
        sets={sets}
        selectedExId={selectedExId}
      />
    </div>
  );
}
