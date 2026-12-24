import { AddOneMoreSetButton, type AddOneMoreSetButtonProps } from "@/components/workout/AddOneMoreSetButton";
import { ExerciseBlockHeader, type ExerciseBlockHeaderProps } from "@/components/workout/ExerciseBlockHeader";
import { SetRow, type SetRowProps } from "@/components/workout/SetRow";
import { averageInterval, type SetInterval } from "@/lib/set-timing";
import { getMatchingGhostSet, getWarmupLabel } from "@/lib/workout-page-helpers";

// 單一動作段落卡片：標頭、組數清單與「多做一組」按鈕
export interface ExerciseBlockCardProps
  extends Omit<ExerciseBlockHeaderProps, "avgInterval">,
    Omit<SetRowProps, "s" | "sIdx" | "interval" | "getWarmupLabel" | "getMatchingGhostSet">,
    Pick<AddOneMoreSetButtonProps, "handleAddOneMoreSet"> {
  /** 整場每組與上一次打勾的間隔（以組 ID 查詢） */
  setIntervals: Map<string, SetInterval>;
}

export function ExerciseBlockCard({
  exIdx,
  exercise,
  exSets,
  setsByExercise,
  ghostSets,
  ghostSession,
  session,
  setIntervals,
  nextUpSet,
  recentPRSetId,
  lastCompletedFormalSetId,
  isSetCompleted,
  isSetNewPR,
  getSetPRDetails,
  cleanSetDisplay,
  handleMoveExercise,
  handleOpenSwapModal,
  handleDeleteEntireExercise,
  handleToggleSetCompleted,
  handleStartEditSet,
  handleMoveSet,
  handleDeleteSet,
  handleQuickAddSubField,
  handleAddOneMoreSet,
}: ExerciseBlockCardProps) {
  return (
      <div
          className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-4 space-y-2.5 shadow-sm"
      >
        <ExerciseBlockHeader
          exIdx={exIdx}
          exercise={exercise}
          exSets={exSets}
          setsByExercise={setsByExercise}
          session={session}
          avgInterval={averageInterval(exSets, setIntervals)}
          isSetNewPR={isSetNewPR}
          handleMoveExercise={handleMoveExercise}
          handleOpenSwapModal={handleOpenSwapModal}
          handleDeleteEntireExercise={handleDeleteEntireExercise}
        />

        {/* 組數清單 (一組一組往下做，標示進行中與完成打勾) */}
        <div className="space-y-1.5">
          {exSets.map((s, sIdx) => (
            <SetRow
              key={s.id}
              s={s}
              sIdx={sIdx}
              exSets={exSets}
              exIdx={exIdx}
              exercise={exercise}
              ghostSets={ghostSets}
              ghostSession={ghostSession}
              session={session}
              nextUpSet={nextUpSet}
              recentPRSetId={recentPRSetId}
              lastCompletedFormalSetId={lastCompletedFormalSetId}
              isSetCompleted={isSetCompleted}
              getWarmupLabel={getWarmupLabel}
              getMatchingGhostSet={getMatchingGhostSet}
              isSetNewPR={isSetNewPR}
              getSetPRDetails={getSetPRDetails}
              cleanSetDisplay={cleanSetDisplay}
              handleToggleSetCompleted={handleToggleSetCompleted}
              handleStartEditSet={handleStartEditSet}
              handleMoveSet={handleMoveSet}
              handleDeleteSet={handleDeleteSet}
              handleQuickAddSubField={handleQuickAddSubField}
              interval={setIntervals.get(s.id)}
            />
          ))}
          {/* 動作卡片底部：多做一組快速加組按鈕 */}
          {session.target_muscle !== "游泳" && session.target_muscle !== "有氧" && exSets.length > 0 && (
            <AddOneMoreSetButton
              exSets={exSets}
              exercise={exercise}
              handleAddOneMoreSet={handleAddOneMoreSet}
            />
          )}
        </div>
      </div>
  );
}
