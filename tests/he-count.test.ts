// Hebrew numbers agree with the noun's gender, in app strings and in the AI's answers.
import { describe, expect, it } from "vitest";
import { heAgree } from "../src/he-count";

describe("Hebrew number agreement", () => {
  it("writes 1 and 2 as words in the noun's gender", () => {
    expect(heAgree("2 מזוודות")).toBe("שתי מזוודות");
    expect(heAgree("1 מזוודות")).toBe("מזוודה אחת");
    expect(heAgree("2 נוסעים")).toBe("שני נוסעים");
    expect(heAgree("1 נוסעים")).toBe("נוסע אחד");
    expect(heAgree("המחירים לכל 2 הנוסעים יחד.")).toBe("המחירים לכל שני הנוסעים יחד.");
    expect(heAgree("2 ערי מפגש נפסלו")).toBe("שתי ערי מפגש נפסלו");
    expect(heAgree("3 מזוודות, 12 טיסות")).toBe("3 מזוודות, 12 טיסות");
  });
  it("fixes number words with the wrong gender", () => {
    expect(heAgree("לוקחים שני מזוודות של 23 ק״ג")).toBe("לוקחים שתי מזוודות של 23 ק״ג");
    expect(heAgree("לשני מזוודות")).toBe("לשתי מזוודות");
    expect(heAgree("שתי נוסעים ושלוש תיקים")).toBe("שני נוסעים ושלושה תיקים");
    expect(heAgree("חמישה טיסות")).toBe("חמש טיסות");
    expect(heAgree("מזוודה אחד ותיק אחת")).toBe("מזוודה אחת ותיק אחד");
    expect(heAgree("מזוודות אחת")).toBe("מזוודה אחת");
    expect(heAgree("הזוג לוקח שני מזוודות של 20 ק״ג כל אחת, והמשפחה שלושה מזוודות")).toBe("הזוג לוקח שתי מזוודות של 20 ק״ג כל אחת, והמשפחה שלוש מזוודות");
    expect(heAgree("זוג קונה את שני ה-20 ק״ג, והמשפחה קונה שלושה ה-20 ק״ג")).toBe("זוג קונה את שתי ה-20 ק״ג, והמשפחה קונה שלוש ה-20 ק״ג");
  });
  it("leaves other uses alone", () => {
    expect(heAgree("ביום שני טסים")).toBe("ביום שני טסים");
    expect(heAgree("קבוצה 2")).toBe("קבוצה 2");
    expect(heAgree("שני הכיוונים")).toBe("שני הכיוונים");
    expect(heAgree("שתי מזוודות ושני נוסעים")).toBe("שתי מזוודות ושני נוסעים");
  });
});
